#!/usr/bin/env node
/**
 * liquidctl2mqtt
 *
 * Polls liquidctl for sensor readings and publishes them to an MQTT broker,
 * along with a Home Assistant device discovery message.
 *
 * Topics:
 *   homeassistant/device/l2m/<hostname>/config  Discovery payload (retained)
 *   l2m/<hostname>/state                        JSON of sensor readings (retained)
 *   l2m/<hostname>/status                       "online" / "offline" (retained)
 *
 * Configuration is via L2M_* environment variables - see README.md.
 */
import mqtt from "mqtt";
import os from "node:os";
import macaddress from "macaddress";
import _ from "lodash";
import si from "systeminformation";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";

const execFileP = promisify(execFile);

const DEFAULT_INTERVAL_SECONDS = 60;

const broker = process.env.L2M_BROKER;
const username = process.env.L2M_USERNAME;
const password = process.env.L2M_PASSWORD;
const refreshInterval = getRefreshInterval();

const hostname = os.hostname();
const stateTopic = `l2m/${hostname}/state`;
const statusTopic = `l2m/${hostname}/status`;
const discoveryTopic = `homeassistant/device/l2m/${hostname}/config`;

// Resolve relative to this file so the script can be started from any directory.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// Options for retained JSON messages. The properties are MQTT 5 only, so they
// have no effect on the default MQTT 3.1.1 connection.
const jsonPublishOptions = {
    qos: 1,
    retain: true,
    properties: {
        payloadFormatIndicator: 1,
        contentType: "application/json"
    }
};

if (!broker) {
    console.error("L2M_BROKER environment variable is not set.");
    process.exit(1);
}

try {
    const [devices, systemInfo] = await Promise.all([initLiquidctl(), fetchSystemInfo()]);
    startMqtt(buildDiscoveryPayload(devices, systemInfo));
} catch (error) {
    console.error("Error during initialization:", error);
    process.exit(1);
}

/** Read the polling interval from the environment, in milliseconds. */
function getRefreshInterval() {
    const seconds = Number(process.env.L2M_INTERVAL || DEFAULT_INTERVAL_SECONDS);
    // setInterval() treats invalid delays as 1ms, which would poll non-stop.
    if (!(seconds > 0)) {
        console.error(`L2M_INTERVAL is not a positive number, using ${DEFAULT_INTERVAL_SECONDS} seconds.`);
        return DEFAULT_INTERVAL_SECONDS * 1000;
    }
    return seconds * 1000;
}

/**
 * Get a MAC address to identify this machine to Home Assistant: the first
 * non-internal interface with an IPv4 address, with the colons removed.
 */
function getMacAddress() {
    return _.chain(macaddress.networkInterfaces())
        .values()
        .find(iface =>
            iface.mac &&
            iface.mac !== "00:00:00:00:00:00" &&
            iface.ipv4
        )
        .get("mac")
        .replace(/:/g, "")
        .value();
}

/** Fetch hardware and OS details. These are optional, so errors aren't fatal. */
async function fetchSystemInfo() {
    try {
        const system = await si.system();
        const osInfo = await si.osInfo();
        return { system, osInfo };
    } catch (error) {
        console.error("Error fetching system information:", error);
        return { system: {}, osInfo: {} };
    }
}

/** Initialize all liquidctl devices, then return their first status reading. */
async function initLiquidctl() {
    try {
        await execFileP("liquidctl", ["--json", "initialize"]);
    } catch (error) {
        // Reading the status may still work, so carry on.
        console.error("Error initializing liquidctl devices:", error.message);
    }
    return getLiquidctlData();
}

/**
 * Read the current status of all liquidctl devices.
 *
 * Returns an array of { bus, address, description, status }, where status is
 * an array of { key, value, unit }. Throws if liquidctl can't be run, reports
 * an error, or returns invalid JSON.
 */
async function getLiquidctlData() {
    const { stdout, stderr } = await execFileP("liquidctl", ["--json", "status"]);
    if (stderr) {
        // liquidctl exits non-zero on errors, so these are only warnings.
        console.error("liquidctl:", stderr.trim());
    }
    return JSON.parse(stdout);
}

/** Flatten liquidctl's per-device status into a single list of sensors. */
function getSensors(devices) {
    return _.flatMap(devices, device =>
        _.map(device.status, sensor => {
            const id = _.toLower(sensor.key).replaceAll(" ", "_");
            return {
                ...sensor,
                id,
                deviceName: device.description,
                uniqueId: `${hostname}${device.address.replaceAll("/", "_")}_${id}`
            };
        })
    );
}

/**
 * Build the Home Assistant device discovery payload, using its abbreviated keys.
 * https://www.home-assistant.io/integrations/mqtt/#device-discovery-payload
 */
function buildDiscoveryPayload(devices, { system, osInfo }) {
    return {
        // Device
        "dev": {
            "ids": getMacAddress(),
            "name": hostname,
            "mf": system.manufacturer,
            "mdl": system.model,
            "sn": system.serial,
            "sw": osInfo.kernel
        },
        // Origin: the software that is providing the data
        "o": {
            "name": pkg.name,
            "sw": pkg.version,
            "url": pkg.homepage
        },
        "cmps": buildComponents(devices),
        "state_topic": stateTopic,
        "availability_topic": statusTopic,
        "qos": 2
    };
}

/** Build the discovery entry for each sensor, keyed by unique ID. */
function buildComponents(devices) {
    const components = {};
    for (const sensor of getSensors(devices)) {
        const component = {
            p: "sensor",
            unique_id: sensor.uniqueId,
            name: `${sensor.deviceName} ${sensor.key}`,
            unit_of_measurement: sensor.unit,
            // Quoted lookup, as IDs can contain characters such as "-" that
            // aren't valid in value_json.<id>.
            value_template: `{{ value_json[${JSON.stringify(sensor.uniqueId)}] }}`
        };
        if (sensor.id.includes("temperature")) {
            component.device_class = "temperature";
        } else if (sensor.id.startsWith("fan")) {
            component.ic = "mdi:fan";
        }
        components[sensor.uniqueId] = component;
    }
    return components;
}

/**
 * Connect to the broker, announce the device and start publishing.
 *
 * Connection problems end the process rather than being retried here, so run
 * this under a supervisor (e.g. systemd) that will restart it.
 */
function startMqtt(discoveryPayload) {
    const client = mqtt.connect(broker, {
        username,
        password,
        // Sent by the broker if we disappear without disconnecting cleanly.
        will: {
            topic: statusTopic,
            payload: "offline",
            qos: 1,
            retain: true
        }
    });

    client.on("connect", () => {
        console.log("Connected to MQTT broker");
        client.publish(statusTopic, "online", { qos: 1, retain: true });
        client.publish(discoveryTopic, JSON.stringify(discoveryPayload), jsonPublishOptions);
        publishLiquidctlData(client);
        setInterval(() => publishLiquidctlData(client), refreshInterval);
    });

    client.on("error", error => {
        console.error("MQTT error:", error);
        process.exit(1);
    });

    client.on("close", () => {
        console.error("Disconnected from MQTT broker");
        process.exit(1);
    });

    const shutdown = () => {
        console.log("Exiting...");
        client.publish(statusTopic, "offline", { qos: 1, retain: true });
        client.end();
        process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

/** Read all sensors and publish their values as one JSON object, keyed by unique ID. */
async function publishLiquidctlData(client) {
    try {
        const state = {};
        for (const sensor of getSensors(await getLiquidctlData())) {
            state[sensor.uniqueId] = sensor.value;
        }
        client.publish(stateTopic, JSON.stringify(state), jsonPublishOptions);
    } catch (error) {
        // Possibly temporary, so skip this update and try again next interval.
        console.error("Error reading liquidctl status:", error.message);
    }
}
