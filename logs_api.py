"""Dungeon log endpoints. Uses the same /webtoken auth as the inventory page."""
import json

from fastapi import APIRouter, Header, HTTPException
from typing import Optional

from inventory_api import _q, auth

router = APIRouter(prefix="/api/logs")

CLASS_NAME = "COALESCE(cd.name, CONCAT(UPPER(LEFT(s.class_key,1)), SUBSTRING(s.class_key,2)))"


def _ts(v):
    return str(v)[:19] if v else None


def _json(v, default):
    try:
        return json.loads(v) if v else default
    except (TypeError, ValueError):
        return default


@router.get("")
def list_runs(authorization: Optional[str] = Header(None)):
    uid = auth(authorization)
    rows = _q(
        f"""SELECT s.id, s.dungeon_id, d.name AS dungeon, d.emoji, {CLASS_NAME} AS class,
                   s.status, s.score, s.round, s.max_rounds,
                   s.player_current_hp, s.player_max_hp, s.boss_current_hp, s.boss_max_hp,
                   s.created_at, s.ended_at,
                   (SELECT COUNT(*) FROM dungeon_log l WHERE l.run_id = s.id) AS log_count
            FROM dungeon_state s
            LEFT JOIN dcfg_dungeons d ON d.dungeon_id = s.dungeon_id
            LEFT JOIN class_data cd ON cd.class_key = s.class_key
            WHERE s.user_id = %s AND s.status <> 'active'
            ORDER BY s.id DESC LIMIT 500""",
        (uid,),
    )
    for r in rows:
        r["created_at"] = _ts(r["created_at"])
        r["ended_at"] = _ts(r["ended_at"])
        r["dungeon"] = r["dungeon"] or f"Dungeon {r['dungeon_id']}"
        for k in ("score", "player_current_hp", "player_max_hp", "boss_current_hp", "boss_max_hp"):
            r[k] = float(r[k] or 0)
    return {"runs": rows}


@router.get("/{run_id}")
def run_detail(run_id: int, authorization: Optional[str] = Header(None)):
    uid = auth(authorization)
    rows = _q(
        f"""SELECT s.id, s.dungeon_id, d.name AS dungeon, d.emoji, d.boss_name,
                   {CLASS_NAME} AS class, s.status, s.score, s.round, s.max_rounds,
                   s.player_current_hp, s.player_max_hp, s.boss_current_hp, s.boss_max_hp,
                   s.player_stats, s.created_at, s.ended_at
            FROM dungeon_state s
            LEFT JOIN dcfg_dungeons d ON d.dungeon_id = s.dungeon_id
            LEFT JOIN class_data cd ON cd.class_key = s.class_key
            WHERE s.id = %s AND s.user_id = %s""",
        (run_id, uid),
    )
    if not rows:
        raise HTTPException(404, "Run not found")
    run = rows[0]
    run["dungeon"] = run["dungeon"] or f"Dungeon {run['dungeon_id']}"
    run["created_at"] = _ts(run["created_at"])
    run["ended_at"] = _ts(run["ended_at"])
    run["player_stats"] = _json(run.pop("player_stats"), {})
    for k in ("score", "player_current_hp", "player_max_hp", "boss_current_hp", "boss_max_hp"):
        run[k] = float(run[k] or 0)

    log = _q(
        """SELECT id, `round`, phase, action, is_auto, roll, hit_chance, hit,
                  dmg_dealt, dmg_taken, healed,
                  player_hp_before, player_hp_after, boss_hp_before, boss_hp_after,
                  slam, window_open, effects_applied, narrative, created_at
           FROM dungeon_log WHERE run_id = %s AND user_id = %s ORDER BY id""",
        (run_id, uid),
    )
    for e in log:
        e["effects"] = _json(e.pop("effects_applied"), [])
        e["created_at"] = _ts(e["created_at"])
        for k in ("roll", "hit_chance", "dmg_dealt", "dmg_taken", "healed",
                  "player_hp_before", "player_hp_after", "boss_hp_before", "boss_hp_after"):
            if e[k] is not None:
                e[k] = float(e[k])
    return {"run": run, "log": log}