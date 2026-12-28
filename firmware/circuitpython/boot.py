# Raspberry Pi Pico CircuitPython: expose an extra USB data serial port.
# Reboot/replug Pico after editing this file.
import usb_cdc
usb_cdc.enable(console=True, data=True)
