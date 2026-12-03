import os
from typing import Optional

import pymysql
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from pymysql.cursors import DictCursor

app = FastAPI(title="Whalehammer API")
CLASSES = {"Berserker", "Hunter", "Guardian", "Tactician"}


def q(sql, args=()):
    """Run a read-only query and return a list of dict rows."""
    conn = pymysql.connect(
        host=os.getenv("DB_HOST", "localhost"),
        user=os.getenv("DB_USER", "whale"),
        password=os.getenv("DB_PASS", ""),
        database=os.getenv("DB_NAME", "whalehammer"),
        charset="utf8mb4",
        cursorclass=DictCursor,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            return cur.fetchall()
    finally:
        conn.close()


@app.get("/api/rankings")
def rankings(cls: Optional[str] = Query(None)):
    if cls and cls not in CLASSES:
        raise HTTPException(400, "Unknown class")
    return q(
        """
        SELECT CAST(p.id AS CHAR) AS id, p.name, p.class, p.level,
               COALESCE(SUM(b.s), 0) AS score,
               MAX(c.accent) AS accent, MAX(c.avatar_seed) AS avatar_seed, MAX(c.title) AS title
        FROM players p
        LEFT JOIN (SELECT player_id, MAX(score) s FROM dungeon_runs
                   GROUP BY player_id, dungeon) b ON b.player_id = p.id
        LEFT JOIN profile_custom c ON c.player_id = p.id
        WHERE (%s IS NULL OR p.class = %s)
        GROUP BY p.id, p.name, p.class, p.level
        ORDER BY score DESC, p.level DESC LIMIT 100
        """,
        (cls, cls),
    )


@app.get("/api/players/{pid}")
def player(pid: int):
    rows = q("SELECT CAST(id AS CHAR) AS id, name, class, level, xp, xp_next, hp, hp_max FROM players WHERE id=%s", (pid,))
    if not rows:
        raise HTTPException(404, "Player not found")
    stats = q("SELECT * FROM player_stats WHERE player_id=%s", (pid,))
    custom = q("SELECT title, bio, accent, avatar_seed FROM profile_custom WHERE player_id=%s", (pid,))
    best = q("SELECT dungeon, MAX(score) AS score, COUNT(*) AS runs FROM dungeon_runs WHERE player_id=%s GROUP BY dungeon ORDER BY score DESC", (pid,))
    total = sum(b["score"] for b in best)
    rank = q(
        """SELECT COUNT(*) + 1 AS r FROM (
             SELECT player_id, SUM(s) t FROM (SELECT player_id, MAX(score) s FROM dungeon_runs GROUP BY player_id, dungeon) x
             GROUP BY player_id HAVING t > %s) y""",
        (total,),
    )[0]["r"]
    stats_row = {k: v for k, v in (stats[0] if stats else {}).items() if k != "player_id"}
    return {
        "player": rows[0],
        "custom": custom[0] if custom else {},
        "stats": stats_row,
        "skills": q("SELECT skill, level FROM skills WHERE player_id=%s ORDER BY level DESC", (pid,)),
        "trinkets": q("SELECT stat, value FROM trinkets WHERE player_id=%s", (pid,)),
        "best": best,
        "runs": q("SELECT dungeon, score, rounds_used, hp_left, outcome, finished_at FROM dungeon_runs WHERE player_id=%s ORDER BY finished_at DESC LIMIT 15", (pid,)),
        "total_score": total,
        "rank": rank,
    }


@app.get("/api/dungeons")
def dungeons():
    rows = q(
        """SELECT r.dungeon, CAST(p.id AS CHAR) AS id, p.name, p.class, MAX(r.score) AS score
           FROM dungeon_runs r JOIN players p ON p.id = r.player_id
           GROUP BY r.dungeon, p.id, p.name, p.class
           ORDER BY r.dungeon, score DESC"""
    )
    out = {}
    for r in rows:
        board = out.setdefault(r["dungeon"], [])
        if len(board) < 10:
            board.append(r)
    return out


# Serve the website. Keep this LAST so /api routes win.
app.mount("/", StaticFiles(directory=os.path.join(os.path.dirname(__file__), "static"), html=True), name="static")