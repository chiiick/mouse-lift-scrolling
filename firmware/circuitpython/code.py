"""Raspberry Pi Pico (CircuitPython) + VL53L4CD over I2C.

USB serial output line example: DIST_MM,24.6
Only this line format matters to the PC software. Any replacement sensor may
send the same line format. CircuitPython is NOT MicroPython; see README.

Wiring: Pico 3V3 OUT (pin 36) -> SENSOR VIN/3V3 (check breakout),
        Pico GND (pin 38) -> GND, GP4 (pin 6) -> SDA, GP5 (pin 7) -> SCL.
"""
import board
import busio
import time
import usb_cdc
import adafruit_vl53l4cd

# May differ if hardware is re-wired. GPIO4/GPIO5 are a valid I2C pair on Pico.
i2c = busio.I2C(board.GP5, board.GP4)  # SCL, SDA
sensor = adafruit_vl53l4cd.VL53L4CD(i2c)
sensor.inter_measurement = 0
sensor.timing_budget = 25  # ms, try 50 for more stability
sensor.start_ranging()

usb = usb_cdc.data or usb_cdc.console
if usb is None:
    raise RuntimeError('USB CDC not enabled. Check boot.py and reconnect USB.')

while True:
    if sensor.data_ready:
        try:
            if sensor.range_status == 0:
                mm = float(sensor.distance) * 10.0  # driver distance returns cm
                usb.write(('DIST_MM,{:.1f}\n'.format(mm)).encode('ascii'))
            sensor.clear_interrupt()
        except (OSError, RuntimeError):
            # Temporary I2C fault; next sample may recover. No stale fake values.
            time.sleep(0.05)
    else:
        time.sleep(0.002)
