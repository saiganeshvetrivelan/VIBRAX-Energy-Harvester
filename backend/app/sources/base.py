"""Common interface for all telemetry data sources (simulation, serial, CSV replay)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Optional

from app.schema import DataOriginType, DataSourceType, TelemetryFrame


class TelemetrySource(ABC):
    """Abstract base class so simulator, serial DAQ, and CSV replay share one contract."""

    source_type: DataSourceType
    data_origin: DataOriginType

    @abstractmethod
    def start(self) -> None:
        """Start or resume producing telemetry frames."""

    @abstractmethod
    def stop(self) -> None:
        """Stop/close resources cleanly."""

    @abstractmethod
    def reset(self) -> None:
        """Reset internal state (counters, accumulators, replay cursor)."""

    @abstractmethod
    def read_frame(self) -> Optional[TelemetryFrame]:
        """Return the next TelemetryFrame, or None if no new frame is currently available."""

    @abstractmethod
    def status(self) -> dict[str, Any]:
        """Return diagnostic metadata about this source."""

    def configure(self, **kwargs: Any) -> None:
        """Optional hook to update source settings (scenario, sample rates, port, etc.)."""
