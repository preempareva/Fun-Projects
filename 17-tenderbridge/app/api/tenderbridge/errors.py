"""One error shape for every failure: {"error": {"code", "message", "details", "request_id"}}."""
from typing import Any


class AppError(Exception):
    status = 400

    def __init__(self, code: str, message: str, status: int | None = None, details: Any = None):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details
        if status:
            self.status = status


def invalid(msg: str, details: Any = None) -> AppError:
    return AppError("INVALID", msg, 422, details)


def not_found(what: str) -> AppError:
    return AppError("NOT_FOUND", f"{what} not found", 404)


def forbidden(msg: str) -> AppError:
    return AppError("FORBIDDEN", msg, 403)


def conflict(code: str, msg: str, details: Any = None) -> AppError:
    return AppError(code, msg, 409, details)


def blocked(msg: str, details: Any = None) -> AppError:
    return AppError("BLOCKED", msg, 409, details)
