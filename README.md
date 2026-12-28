# Mouse Lift Scrolling

## Overview

A local scrolling study app for comparing regular wheel scrolling,
button-boosted scrolling, scrollbar use, and two mouse-lift controls.

## Contributions

This was a four-person HCI project. The team built the study app,
task presentation, input logging, and USB serial and BLE sensor
integration. Individual responsibilities require confirmation.

## Results

The software checks passed with 19 Python tests, 15 Node.js tests, and
16 Chromium end-to-end checks. They cover the local service, mocked BLE,
scrolling logic, protocol balancing, and the browser trial and export flows. The app records completion time,
wheel input, and movement for each trial.

## Getting Started

Run with Python 3.10 or newer. The app opens locally on port 8765.

```sh
python app.py
```

Use the wheel-based conditions for a hardware-free demo. To try lift
controls without a device, calibrate the simulated input, enable lift
simulation, and hold `L` during a lift trial. See the
[sensor guide](docs/SENSOR_PROTOCOL.md) for hardware setup.

```sh
python -m unittest discover -s tests -p 'test_*.py'
npm run test:logic
```

Node.js is needed for JavaScript tests. To run the browser checks on Linux
or macOS, use the locked dependency and install Chromium.

```sh
npm ci
npx playwright install chromium
PYTHON=python3 npm run test:e2e
```

Bundled PDF.js, font, and pyserial license notices are kept beside their
respective assets.

## Limitations

Simulation verifies software interaction only. Physical sensor accuracy
and Windows global wheel capture require hardware checks. Trial-level
participant records are kept outside this repository.
