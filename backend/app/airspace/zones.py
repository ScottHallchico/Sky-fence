"""Protected, caution, and virtual holding zone geometry in local ENU meters."""

from dataclasses import dataclass
from enum import Enum
import math

from app.simulation.state import Vector3


class ZoneType(str, Enum):
    """Operational classification of an airspace volume."""

    PROTECTED = "protected"
    CAUTION = "caution"
    HOLDING = "holding"


class ZoneShape(str, Enum):
    """Supported 3D zone geometries."""

    BOX = "box"
    CYLINDER = "cylinder"


@dataclass(frozen=True, slots=True)
class AirspaceZone:
    """Named 3D airspace volume in local ENU meters."""

    zone_id: str
    name: str
    zone_type: ZoneType
    shape: ZoneShape
    description: str
    active: bool = True
    approach_buffer_m: float = 28.0
    # Box bounds (when shape == BOX)
    x_min: float = 0.0
    x_max: float = 0.0
    y_min: float = 0.0
    y_max: float = 0.0
    # Cylinder parameters (when shape == CYLINDER)
    center_x: float = 0.0
    center_y: float = 0.0
    radius_m: float = 0.0
    # Shared altitude band
    z_min: float = 0.0
    z_max: float = 100.0

    def distance_to_point(self, point: Vector3) -> float:
        """Euclidean distance in meters from point to zone volume (0.0 if inside)."""
        dz = 0.0
        if point.z < self.z_min:
            dz = self.z_min - point.z
        elif point.z > self.z_max:
            dz = point.z - self.z_max

        if self.shape == ZoneShape.BOX:
            dx = 0.0
            if point.x < self.x_min:
                dx = self.x_min - point.x
            elif point.x > self.x_max:
                dx = point.x - self.x_max

            dy = 0.0
            if point.y < self.y_min:
                dy = self.y_min - point.y
            elif point.y > self.y_max:
                dy = point.y - self.y_max

            return math.sqrt(dx * dx + dy * dy + dz * dz)

        horiz_dist = math.hypot(point.x - self.center_x, point.y - self.center_y)
        dr = max(0.0, horiz_dist - self.radius_m)
        return math.sqrt(dr * dr + dz * dz)

    def contains(self, point: Vector3) -> bool:
        """Return True when point lies inside the 3D zone volume."""
        return self.distance_to_point(point) <= 0.0


DEFAULT_AIRSPACE_ZONES: list[AirspaceZone] = [
    AirspaceZone(
        zone_id="zone-runway-core",
        name="Runway 36/18 Protected Corridor",
        zone_type=ZoneType.PROTECTED,
        shape=ZoneShape.BOX,
        description="Active runway approach, departure, and surface safety volume.",
        x_min=-36.0,
        x_max=36.0,
        y_min=-235.0,
        y_max=235.0,
        z_min=0.0,
        z_max=85.0,
        approach_buffer_m=30.0,
    ),
    AirspaceZone(
        zone_id="zone-atc-tower",
        name="ATC Tower Control Buffer",
        zone_type=ZoneType.PROTECTED,
        shape=ZoneShape.CYLINDER,
        description="Restricted cylinder protecting control tower radar and line-of-sight.",
        center_x=125.0,
        center_y=75.0,
        radius_m=48.0,
        z_min=0.0,
        z_max=95.0,
        approach_buffer_m=26.0,
    ),
    AirspaceZone(
        zone_id="zone-terminal-apron",
        name="Terminal & Apron Caution Area",
        zone_type=ZoneType.CAUTION,
        shape=ZoneShape.BOX,
        description="Ground operations caution zone covering terminal stands and jetbridges.",
        x_min=65.0,
        x_max=190.0,
        y_min=-85.0,
        y_max=65.0,
        z_min=0.0,
        z_max=65.0,
        approach_buffer_m=20.0,
    ),
    AirspaceZone(
        zone_id="zone-holding-sw",
        name="Recommended Safe Holding Area (SW)",
        zone_type=ZoneType.HOLDING,
        shape=ZoneShape.CYLINDER,
        description="Designated non-contact virtual holding cylinder clear of runway traffic.",
        center_x=-150.0,
        center_y=-140.0,
        radius_m=42.0,
        z_min=10.0,
        z_max=80.0,
        approach_buffer_m=0.0,
    ),
]


def get_default_zones() -> list[AirspaceZone]:
    """Return a copy of the default fictional airport airspace zones."""
    return list(DEFAULT_AIRSPACE_ZONES)
