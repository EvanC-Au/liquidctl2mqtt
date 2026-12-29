# liquidctl2mqtt
Publishes [liquidctl](https://github.com/liquidctl/liquidctl) sensor data to MQTT, with automatic discovery for [Home Assistant](https://www.home-assistant.io/).

Every sensor liquidctl reports (temperatures, fan and pump speeds, etc.) appears in Home Assistant under a single device for the computer, along with its manufacturer, model, serial number and kernel version.

This was built for my own fairly specific environment and hasn't been tested widely. It's designed for Linux - it might work on other OSes but I haven't tried it. It only provides sensors, and can't control coolers.

## Requirements
- [liquidctl](https://github.com/liquidctl/liquidctl#installation), available on the `PATH`
- [Node.js](https://nodejs.org/) 18.2 or newer
- An MQTT broker
- Optionally, Home Assistant with the [MQTT integration](https://www.home-assistant.io/integrations/mqtt/) set up, using the default `homeassistant` discovery prefix

## Installation
1. Check that liquidctl can see your devices, using the same user that will run liquidctl2mqtt:
   ```sh
   liquidctl initialize
   liquidctl status
   ```
   If this only works as root, see liquidctl's documentation on [udev rules](https://github.com/liquidctl/liquidctl#installation).
2. Download this repo and fetch its dependencies:
   ```sh
   git clone https://github.com/EvanC-Au/liquidctl2mqtt.git
   cd liquidctl2mqtt
   npm ci
   ```
3. Set the environment variables below and run it:
   ```sh
   L2M_BROKER=mqtt://192.168.1.10:1883 L2M_USERNAME=user L2M_PASSWORD=pass node index.js
   ```

### Configuration
Configuration is via the following environment variables. The names are case-sensitive.

| Variable       | Description                                             | Required | Example                    |
|----------------|---------------------------------------------------------|----------|----------------------------|
| `L2M_BROKER`   | MQTT broker URL, including the protocol (`mqtt://` etc.) | Yes      | `mqtt://192.168.1.10:1883` |
| `L2M_USERNAME` | MQTT broker username                                    | No       | `liquidctl`                |
| `L2M_PASSWORD` | MQTT broker password                                    | No       | `secret`                   |
| `L2M_INTERVAL` | Refresh interval in seconds (default `60`)              | No       | `30`                       |

### Running as a service
liquidctl2mqtt exits if it can't read your devices at startup, or if it can't reach or loses connection to the broker. It relies on something else to restart it, such as systemd.

This example assumes the repo is in `/opt/liquidctl2mqtt`. Put your configuration in `/etc/liquidctl2mqtt.env`, readable only by root (`chmod 600`):
```ini
L2M_BROKER=mqtt://192.168.1.10:1883
L2M_USERNAME=user
L2M_PASSWORD=pass
```

Then create `/etc/systemd/system/liquidctl2mqtt.service`. It runs as root unless you add a `User=` line, and you may need to change the path to `node` (check with `which node`):
```ini
[Unit]
Description=Publish liquidctl sensors to MQTT
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
ExecStart=/usr/bin/node /opt/liquidctl2mqtt/index.js
EnvironmentFile=/etc/liquidctl2mqtt.env
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

Enable and start it, then check the logs:
```sh
sudo systemctl daemon-reload
sudo systemctl enable --now liquidctl2mqtt
journalctl -u liquidctl2mqtt -f
```

## MQTT topics
All messages are retained.

| Topic                                        | Content                                           |
|----------------------------------------------|---------------------------------------------------|
| `l2m/<hostname>/state`                       | JSON object of sensor IDs and their values        |
| `l2m/<hostname>/status`                      | `online` or `offline`                             |
| `homeassistant/device/l2m/<hostname>/config` | Home Assistant device discovery message           |

Sensor IDs combine the hostname, device address and sensor name, for example:
```json
{
  "myhost_dev_hidraw0_liquid_temperature": 30.1,
  "myhost_dev_hidraw0_fan_1_speed": 900
}
```

## Known limitations
- Sensors are only detected at startup, so restart liquidctl2mqtt after adding or removing hardware.
- Sensor IDs include the device address (e.g. `/dev/hidraw0`). If that changes, Home Assistant will see new sensors.
- If liquidctl fails while running, the error is logged and Home Assistant keeps showing the last values until a reading succeeds.
- Home Assistant only accepts letters, numbers, `-` and `_` in discovery topics, so discovery won't work if your hostname contains other characters, such as dots.

## License
[MIT](LICENSE)
