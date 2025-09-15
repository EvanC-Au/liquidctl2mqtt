import mqtt from "mqtt";
import os from "os";
let m_broker = process.env.L2M_BROKER;
let m_username = process.env.L2M_USERNAME;
let m_password = process.env.L2M_PASSWORD;
let refreshinterval = process.env.L2M_INTERVAL;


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