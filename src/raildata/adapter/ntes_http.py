"""HTTPS transport for an authorized NTES interface returning decoded JSON."""

from collections.abc import Iterator
from contextlib import contextmanager
from urllib.parse import urlsplit

import httpx

from raildata.adapter.ntes import (
    NtesSchedulePayloadError,
    NtesScheduleTimeout,
    NtesScheduleTransportError,
)
from raildata.domain.contracts import ScheduleAccessDenied

_TRAIN_MARKER = "{train_number}"


class NtesHttpTransport:
    def __init__(self, url_template: str, *, bearer_token: str | None):
        url = urlsplit(url_template)
        if (
            url.scheme != "https"
            or not url.hostname
            or url.username is not None
            or url.password is not None
            or "#" in url_template
            or _TRAIN_MARKER in url.netloc
            or url_template.count(_TRAIN_MARKER) != 1
        ):
            raise ValueError("Use an HTTPS timetable URL with one {train_number} in its path or query")
        self._url_template = url_template
        self._headers = {"Accept": "application/json"}
        if bearer_token:
            self._headers["Authorization"] = f"Bearer {bearer_token}"
        self._client: httpx.Client | None = None

    @contextmanager
    def open(self) -> Iterator[None]:
        with httpx.Client(headers=self._headers, timeout=10.0, follow_redirects=False) as client:
            self._client = client
            try:
                yield
            finally:
                self._client = None

    def fetch(self, train_number: str) -> object:
        client = self._client
        if client is None:
            raise NtesScheduleTransportError("NTES schedule transport is inactive")
        try:
            response = client.get(self._url_template.replace(_TRAIN_MARKER, train_number))
        except httpx.TimeoutException as exc:
            raise NtesScheduleTimeout("NTES schedule request timed out") from exc
        except httpx.RequestError as exc:
            raise NtesScheduleTransportError("NTES schedule transport failed") from exc

        if response.status_code in (401, 403):
            raise ScheduleAccessDenied("NTES denied access to the timetable interface")
        if not response.is_success:
            raise NtesScheduleTransportError(f"NTES returned HTTP {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise NtesSchedulePayloadError("NTES did not return a JSON timetable") from exc
