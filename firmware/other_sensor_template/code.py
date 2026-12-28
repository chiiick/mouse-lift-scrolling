"""Sensor-agnostic CircuitPython firmware sketch.
Change read_distance_mm() to use your actual I2C/UART/ADC sensor driver.
The PC does not need to know which sensor is connected.
"""
import time
import usb_cdc


def read_distance_mm():
    # TODO: Replace with actual sensor driver. Must return millimetres (float).
    # Return None when measurement is unavailable or invalid.
    raise NotImplementedError('Implement read_distance_mm for the selected sensor')


usb = usb_cdc.data or usb_cdc.console
while True:
    mm = read_distance_mm()
    if mm is not None and 2 <= mm <= 500:
        usb.write(('DIST_MM,{:.2f}\n'.format(mm)).encode('ascii'))
    time.sleep(0.025)  # target 20–40 Hz; adjust based on sensor timing
