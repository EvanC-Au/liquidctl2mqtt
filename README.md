# liquidctl2mqtt
Publishes [liquidctl](https://github.com/liquidctl/liquidctl) sensor data to MQTT. 

Designed for use on Linux - might work on other OSes but I haven't tried it yet. Includes discovery structure and some extra system data for Home Assistant.

Built for a very specific environment I have so I haven't been able to test more widely. Currently only provides sensors, doesn't allow control of coolers from the MQTT end.

## Installation 
Currently very much manual - I'll write a script for this at some stage:
- Install `liquidctl` and test
- Download this repo to a location of your choice
- `npm install` to fetch dependencies
- Create environment variables for your config (see below)
- Run `index.js`
- Set up a systemd service if you want it to always run

### Configuration 
Configuration is via the following environment variables:
| Variable     | Description                                 | Example |
|--------------|---------------------------------------------|---------|
| l2m_broker   | MQTT broker hostname or IP address and port |         |
| l2m_username | MQTT broker username                        |         |
| l2m_password | MQTT broker password                        |         |
| l2m_interval | Refresh interval in seconds                 |         |
