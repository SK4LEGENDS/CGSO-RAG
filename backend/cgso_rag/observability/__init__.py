"""Logging (and, later, tracing) shared by the API and the scripts."""

from cgso_rag.observability.logs import bind, configure_logging, current, redact

__all__ = ["bind", "configure_logging", "current", "redact"]
