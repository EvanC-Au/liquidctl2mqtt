#!/usr/bin/env node
import mqtt from "mqtt";
import os from "os";
import macaddress from "macaddress";
import _ from "lodash";
import si from "systeminformation";
import { promisify } from 'node:util';
import { execFile } from "node:child_process";
import { readFileSync } from "fs";

const execFileP = promisify(execFile);

let m_broker = process.env.L2M_BROKER;
let m_username = process.env.L2M_USERNAME;
let m_password = process.env.L2M_PASSWORD;
let hostname = os.hostname();
let sys_macAddress;

sys_macAddress = _.chain(macaddress.networkInterfaces())
    .values()
    .flatten()
    .find(iface =>
        iface.mac &&
        iface.mac !== "00:00:00:00:00:00" &&
        iface.ipv4
    )
    .get("mac")
    .replace(/:/g, "")
    .value();


let refreshinterval = (process.env.L2M_INTERVAL || 60) * 1000;

const pkg = JSON.parse(readFileSync("./package.json", "utf8"));

let hadiscovery;
let client;
let refresh;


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

async function initLiquidctl() {
    // Initialize liquidctl and fetch data

    await execFileP('liquidctl', ['--json', 'initialize']).catch(() => console.error);

    let liqdata = await getLiquidctlData().catch(error => {
        console.error(error);
    });
    return liqdata;

}

async function getLiquidctlData() {
    let result = await execFileP('liquidctl', ['--json', 'status']).catch(() => console.error);;
    if (result.stderr) {
        console.error(stderr);
    } else {
    try {

        const data = JSON.parse(result.stdout);

        return data;
    } catch (parseError) {
        throw (`Error parsing liquidctl output: ${parseError}`);
    }
}
}


if (!m_broker) {
    console.error("L2M_BROKER environment variable is not set.");
    process.exit(1);
}

await Promise.all([initLiquidctl(), fetchSystemInfo()]).then(([ctlstatus, sysinfo]) => {
    buildSensorList(ctlstatus);
    hadiscovery = {
        "dev": {
            "ids": sys_macAddress,
            "name": hostname,
            "mf": sysinfo.system.manufacturer,
            "mdl": sysinfo.system.model,
            "sn": sysinfo.system.serial,
            "sw": sysinfo.osInfo.kernel,
        },
        "o": {
            "name": pkg.name || "liquidctl2mqtt",
            "sw": pkg.version || "0.1",
            "url": pkg.homepage || ""
        },
        "cmps": buildSensorList(ctlstatus),
        "state_topic": `l2m/${hostname}/state`,
        "availability_topic": `l2m/${hostname}/status`,
        "qos": 2
    }
    client = mqtt.connect(m_broker, {
        username: m_username,
        password: m_password,
        will: {
            topic: `l2m/${hostname}/status`,
            payload: "offline",
            qos: 1,
            retain: true
        }
    });


    client.on("connect", function () {
        console.log("Connected to MQTT broker");
        client.publish(`l2m/${hostname}/status`, "online", { qos: 1, retain: true });
        client.publish(
            `homeassistant/device/l2m/${hostname}/config`,
            JSON.stringify(hadiscovery),
            {
                qos: 1,
                retain: true,
                properties: {
                    payloadFormatIndicator: 1,
                    contentType: "application/json"
                }
            }
        );
        publishLiquidctlData();
        refresh = setInterval(publishLiquidctlData, refreshinterval);
    });

    client.on("error", function (error) {
        console.log("Can't connect to MQTT broker: " + error);
        process.exit(1);
    });

    client.on("close", function () {
        console.log("Disconnected from MQTT broker");
        process.exit(1);
    });

    process.on("SIGINT", function () {
        console.log("Exiting...");
        client.publish(`l2m/${hostname}/status`, "offline", { qos: 1, retain: true });
        client.end();
        process.exit(0);
    });

    process.on("SIGTERM", function () {
        console.log("Exiting...");
        client.publish(`l2m/${hostname}/status`, "offline", { qos: 1, retain: true });
        client.end();
        process.exit(0);
    });


}).catch(error => {
    console.error("Error during initialization:", error);
    process.exit(1);
});


function publishLiquidctlData() {
  
    getLiquidctlData().then(ctlstatus => {
  
        let sensors = _.flatMap(ctlstatus, device => {
            return _.map(device.status, sensor => {
                sensor.deviceaddr = device.address;
                sensor.devicename = device.description;
                sensor.unkey = _.toLower(sensor.key).replaceAll(" ", "_");
                sensor.unique_id = `${hostname}${device.address.replaceAll("/", "_")}_${sensor.unkey}`;
                return sensor;
            });
        });
        let status = {};
        sensors.forEach(sensor => {
            status[sensor.unique_id] = sensor.value;
        });
       
        client.publish(
            `l2m/${hostname}/state`,
            JSON.stringify(status),
            {
                qos: 1,
                retain: true,
                properties: {
                    payloadFormatIndicator: 1,
                    contentType: "application/json"
                }
            }
        );
    });

}

function buildSensorList(status) {
    let sensors = _.flatMap(status, device => {
        return _.map(device.status, sensor => {
            sensor.deviceaddr = device.address;
            sensor.devicename = device.description;
            sensor.unkey = _.toLower(sensor.key).replaceAll(" ", "_");
            sensor.unique_id = `${hostname}${device.address.replaceAll("/", "_")}_${sensor.unkey}`;
            return sensor;
        });
    });
    
    let components = {};
    sensors.forEach(sensor => {
        let component = {};
        component.p = "sensor";
        component.unique_id = sensor.unique_id;
        if (sensor.unkey.substring(0, 11) === "temperature") {
            component.device_class = "temperature";
        } else if (sensor.unkey.substring(0, 3) === "fan") {
            component.ic = "mdi:fan";
        }
        component.name = `${sensor.devicename} ${sensor.key}`;
        component.unit_of_measurement = sensor.unit;
        component.value_template = `{{ value_json.${sensor.unique_id} }}`;
        components[sensor.unique_id] = component;
    });
    return components;
}
