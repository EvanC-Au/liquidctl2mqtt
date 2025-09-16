import mqtt from "mqtt";
import os from "os";
import macaddress from "macaddress";
import _ from "lodash";
import si from "systeminformation";
import { readFileSync } from "fs";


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

let refreshinterval = process.env.L2M_INTERVAL;

const pkg = JSON.parse(readFileSync("./package.json", "utf8"));

// TODO: Fix OS/Manufacturer data fetching
// TODO: Remove hardcoded test sensor 
let hadiscovery = {
    "dev": {
        "ids": sys_macAddress,
        "name": hostname,
        "mf": si.system.manufacturer,
        "mdl": si.system.model,
        "sw": si.osInfo.kernel,
    },
    "o": {
        "name": pkg.name || "liquidctl2mqtt",
        "sw": pkg.version || "0.1",
        "url": pkg.homepage || ""
    },
    "cmps": {
        "test_sensor": {
            "p": "sensor",
            "device_class": "temperature",
            "unit_of_measurement": "°C",
            "value_template": "{{25}}",
            "unique_id": "temp01ae_t"
        }
    },
    "state_topic": `l2m/${hostname}/status`,
    "qos": 2
}


let client = mqtt.connect(m_broker, {
    username: m_username,
    password: m_password,
    will: {
        topic: `l2m/${hostname}/status`,
        payload: "offline",
        qos: 1,
        retain: true
    }
});

let refresh;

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

function publishLiquidctlData() {
    // TODO: Implement liquidctl data fetching and publishing logic here
}