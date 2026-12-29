"""Safe deterministic AST-based calculator tool (zero eval/exec)."""

from __future__ import annotations

import ast
import json
import math
import operator
from typing import Any, Callable

from tools.registry import ToolDefinition

_MAX_EXPRESSION_LEN = 300
_MAX_AST_NODES = 120
_MAX_EXPONENT = 1000

_BIN_OPS: dict[type[ast.operator], Callable[[float, float], float]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
}

_UNARY_OPS: dict[type[ast.unaryop], Callable[[float], float]] = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}

_SAFE_CONSTS: dict[str, float] = {
    "pi": math.pi,
    "e": math.e,
}

_SAFE_FUNCS: dict[str, Callable[..., Any]] = {
    "sqrt": math.sqrt,
    "abs": abs,
    "round": round,
    "floor": math.floor,
    "ceil": math.ceil,
    "pow": lambda a, b: _safe_pow(a, b),
    "min": min,
    "max": max,
    "sum": lambda *args: sum(args[0]) if len(args) == 1 and isinstance(args[0], (list, tuple)) else sum(args),
    "mean": lambda *args: _safe_mean(*args),
    "avg": lambda *args: _safe_mean(*args),
    "log": math.log,
    "log10": math.log10,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "percent_of": lambda pct, total: (float(pct) / 100.0) * float(total),
    "c_to_f": lambda c: (float(c) * 9.0 / 5.0) + 32.0,
    "f_to_c": lambda f: (float(f) - 32.0) * 5.0 / 9.0,
    "km_to_miles": lambda km: float(km) * 0.621371,
    "miles_to_km": lambda mi: float(mi) / 0.621371,
}


def _safe_pow(base: float, exp: float) -> float:
    if abs(float(exp)) > _MAX_EXPONENT:
        raise ValueError(f"Exponent magnitude exceeds safe limit ({_MAX_EXPONENT}).")
    res = float(base) ** float(exp)
    if not math.isfinite(res):
        raise ValueError("Result is not finite.")
    return res


def _safe_mean(*args: Any) -> float:
    vals = args[0] if len(args) == 1 and isinstance(args[0], (list, tuple)) else args
    if not vals:
        raise ValueError("mean() requires at least one number.")
    return sum(float(v) for v in vals) / len(vals)


def _eval_node(node: ast.AST) -> Any:
    if isinstance(node, ast.Expression):
        return _eval_node(node.body)

    if isinstance(node, ast.Constant):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise ValueError(f"Unsupported constant type: {type(node.value).__name__}")
        return float(node.value) if isinstance(node.value, float) else int(node.value)

    if isinstance(node, ast.Name):
        if node.id in _SAFE_CONSTS:
            return _SAFE_CONSTS[node.id]
        raise ValueError(f"Unknown identifier: {node.id}")

    if isinstance(node, ast.UnaryOp):
        op_fn = _UNARY_OPS.get(type(node.op))
        if op_fn is None:
            raise ValueError(f"Unsupported unary operator: {type(node.op).__name__}")
        return op_fn(_eval_node(node.operand))

    if isinstance(node, ast.BinOp):
        left = _eval_node(node.left)
        right = _eval_node(node.right)
        if isinstance(node.op, ast.Pow):
            return _safe_pow(left, right)
        op_fn = _BIN_OPS.get(type(node.op))
        if op_fn is None:
            raise ValueError(f"Unsupported binary operator: {type(node.op).__name__}")
        if isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)) and right == 0:
            raise ValueError("Division by zero.")
        res = op_fn(left, right)
        if isinstance(res, float) and not math.isfinite(res):
            raise ValueError("Result is not finite.")
        return res

    if isinstance(node, (ast.List, ast.Tuple)):
        return [_eval_node(elt) for elt in node.elts]

    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name):
            raise ValueError("Only direct safe math function calls are allowed.")
        fn = _SAFE_FUNCS.get(node.func.id)
        if fn is None:
            raise ValueError(f"Unsupported function: {node.func.id}")
        if node.keywords:
            raise ValueError("Keyword arguments are not supported.")
        args = [_eval_node(arg) for arg in node.args]
        res = fn(*args)
        if isinstance(res, float) and not math.isfinite(res):
            raise ValueError("Result is not finite.")
        return res

    raise ValueError(f"Disallowed expression element: {type(node).__name__}")


def _normalize_expression(expr: str) -> str:
    cleaned = (expr or "").strip()
    cleaned = cleaned.replace("^", "**").replace("×", "*").replace("÷", "/").replace("−", "-")
    return cleaned


def calculate(expression: str) -> str:
    """Safely evaluate a mathematical expression and return verified JSON."""
    raw = str(expression or "").strip()
    if not raw:
        return json.dumps({"ok": False, "verified": False, "expression": raw, "error": "Expression is required."})
    if len(raw) > _MAX_EXPRESSION_LEN:
        return json.dumps({"ok": False, "verified": False, "expression": raw[:80], "error": "Expression is too long."})

    normalized = _normalize_expression(raw)
    try:
        tree = ast.parse(normalized, mode="eval")
        node_count = sum(1 for _ in ast.walk(tree))
        if node_count > _MAX_AST_NODES:
            raise ValueError("Expression is too complex.")
        result = _eval_node(tree)
        if isinstance(result, float):
            if abs(result - round(result)) < 1e-12 and abs(result) < 1e15:
                formatted: int | float = int(round(result))
            else:
                formatted = round(result, 10)
        else:
            formatted = result
        return json.dumps({
            "ok": True,
            "verified": True,
            "expression": raw,
            "result": formatted,
        })
    except Exception as exc:
        return json.dumps({
            "ok": False,
            "verified": False,
            "expression": raw,
            "error": str(exc),
        })


def build_calc_tools() -> list[ToolDefinition]:
    """Build ToolDefinition list for deterministic math calculation."""
    return [
        ToolDefinition(
            name="calculate",
            description=(
                "Safely and deterministically evaluate math expressions (arithmetic, %, modulo, "
                "sqrt, pow, mean/avg, sum, round, log, trig, weighted GPA, unit conversions like "
                "f_to_c, c_to_f, km_to_miles). Always use this instead of mental math."
            ),
            parameters={
                "type": "object",
                "properties": {
                    "expression": {
                        "type": "string",
                        "description": "Math expression, e.g. '(148 * 27) - 639', '9876 % 37', 'sqrt(2025) + 2**8', or 'mean(72, 85, 91)'.",
                    }
                },
                "required": ["expression"],
            },
            handler=calculate,
        )
    ]
