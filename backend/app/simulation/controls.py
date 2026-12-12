"""Validation and normalization utilities for virtual drone control inputs."""

import math

from app.simulation.state import ControlCommand


def validate_control_input(
    forward: float,
    strafe: float,
    vertical: float,
) -> ControlCommand:
    """Validate finite bounds [-1.0, 1.0] for control axes."""
    for name, value in (
        ("forward", forward),
        ("strafe", strafe),
        ("vertical", vertical),
    ):
        if not math.isfinite(value):
            raise ValueError(f"Control axis '{name}' must be finite, got {value!r}")
        if value < -1.0 or value > 1.0:
            raise ValueError(
                f"Control axis '{name}' must be within [-1.0, 1.0], got {value}"
            )
    return ControlCommand(
        forward=float(forward),
        strafe=float(strafe),
        vertical=float(vertical),
    )


def normalize_horizontal_axes(command: ControlCommand) -> tuple[float, float, float]:
    """Return (ux_east, uy_north, uz_up) with unit-circle clamped horizontal input.

    Diagonal WASD combinations (e.g., W + D) are normalized so horizontal
    acceleration does not exceed cardinal single-key acceleration.
    """
    ux = command.strafe
    uy = command.forward
    horiz_mag = math.hypot(ux, uy)
    if horiz_mag > 1.0:
        ux /= horiz_mag
        uy /= horiz_mag
    return ux, uy, command.vertical
