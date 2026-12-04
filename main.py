import os
from typing import Optional
import re
import pymysql
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from pymysql.cursors import DictCursor

app = FastAPI(title="Whalehammer API")
CLASSES = {"berserker", "hunter", "guardian", "tactician"}
MAX_STAMINA = 10
XP_REQUIREMENTS = {
    1: 50,
    2: 100,
    3: 200,
    4: 400,
    5: 700,
    6: 1100,
    7: 1600,
    8: 2200,
    9: 2900,
    10: 100000,
}


def q(sql, args=()):
    """Run a read-only query and return a list of dictionary rows."""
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


def display_name(user_id):
    return f"Player {str(user_id)[-4:]}"




# ---------------------------------------------------------------- BLOCK A ---
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
ACCENTS = {"Berserker": "#d0687d", "Hunter": "#5cc0b6", "Guardian": "#9f8cf2", "Tactician": "#d8a845"}
# Old / alternate type names the bot may already have stored -> canonical name
TYPE_ALIASES = {
    "profile_pic": "avatar",
    "banner": "profile_background",
    "frame": "profile_border",
    "glow": "name_color",
    "name": "name_color",
}
COLOUR_TYPES = {"avatar_frame", "profile_border", "ranking_border", "name_color"}
PAINT_TYPES = {"profile_background", "ranking_background"}
 
 
def hex_or_none(value):
    return value if value and HEX.match(value) else None
 
 
def paint_value(row):
    """Background value: image URL, else 2-colour gradient, else single colour."""
    image = (row.get("image") or "").strip()
    if image:
        return image
    c1, c2 = hex_or_none(row.get("custom_colour")), hex_or_none(row.get("custom_colour2"))
    if c1 and c2:
        angle = int(row.get("gradient_angle") or 135) % 361
        return f"linear-gradient({angle}deg,{c1},{c2})"
    return c1
 
 
def build_custom(rows):
    """Turn equipped cosmetic rows into the `custom` dict the website reads."""
    custom = {}
    for row in rows:
        kind = (row["cosmetic_type"] or "").lower()
        kind = TYPE_ALIASES.get(kind, kind)
        if kind == "title":
            custom["title"] = row["cosmetic_name"]
        elif kind == "avatar":
            custom["avatar_url"] = (row.get("image") or None)
        elif kind == "avatar_frame":
            # a picture frame (image URL) wins over a plain colour frame
            custom[kind] = (row.get("image") or "").strip() or hex_or_none(row.get("custom_colour"))
        elif kind in COLOUR_TYPES:
            custom[kind] = hex_or_none(row.get("custom_colour"))
        elif kind in PAINT_TYPES:
            custom[kind] = paint_value(row)
    return custom
 
 
COSMETIC_COLS = """e.user_id, e.cosmetic_type, c.cosmetic_name, c.description, c.image,
                   c.custom_colour, c.custom_colour2, c.gradient_angle, c.emoji"""
 
 
def cosmetics_for(user_id):
    rows = q(
        f"""SELECT {COSMETIC_COLS}
            FROM equipped_cosmetics e
            JOIN cosmetics_inventory c
              ON c.id = e.cosmetic_id AND c.user_id = e.user_id
            WHERE e.user_id = %s""",
        (user_id,),
    )
    return build_custom(rows)
 
 
def cosmetics_map(user_ids):
    """One query for many players -> {str(user_id): custom dict}. Used by rankings."""
    if not user_ids:
        return {}
    marks = ",".join(["%s"] * len(user_ids))
    rows = q(
        f"""SELECT {COSMETIC_COLS}
            FROM equipped_cosmetics e
            JOIN cosmetics_inventory c
              ON c.id = e.cosmetic_id AND c.user_id = e.user_id
            WHERE e.user_id IN ({marks})""",
        tuple(user_ids),
    )
    grouped = {}
    for row in rows:
        grouped.setdefault(str(row["user_id"]), []).append(row)
    return {uid: build_custom(r) for uid, r in grouped.items()}
 
 ##--------------------------------------------------------
 
 


def best_dungeon_scores(user_id):
    return q(
        """SELECT d.dungeon_id, d.name AS dungeon, d.emoji, MAX(r.score) AS score,
                  COUNT(*) AS runs
           FROM dungeon_state r
           JOIN dcfg_dungeons d ON d.dungeon_id = r.dungeon_id
           WHERE r.user_id = %s AND r.ended_at IS NOT NULL
           GROUP BY d.dungeon_id, d.name, d.emoji
           ORDER BY score DESC""",
        (user_id,),
    )


def dungeon_total(best):
    return sum(float(row["score"] or 0) for row in best)


@app.get("/api/rankings")
def rankings(cls: Optional[str] = Query(None)):
    if cls and cls.lower() not in CLASSES:
        raise HTTPException(400, "Unknown class")
    rows = q(
        """SELECT CAST(p.user_id AS CHAR) AS id,
                  COALESCE(NULLIF(p.name, ''), CONCAT('Player ', RIGHT(CAST(p.user_id AS CHAR), 4))) AS name,
                  COALESCE(cd.name, CONCAT(UPPER(LEFT(pc.class_key, 1)), SUBSTRING(pc.class_key, 2))) AS class,
                  p.level, p.xp, COALESCE(SUM(db.best_score), 0) AS score,
                  CAST(p.user_id AS CHAR) AS avatar_seed,
                  COALESCE(MAX(od.total_damage), 0) AS open_world_score
           FROM players p
           LEFT JOIN player_classes pc ON pc.user_id = p.user_id
           LEFT JOIN class_data cd ON cd.class_key = pc.class_key
           LEFT JOIN (
             SELECT user_id, dungeon_id, MAX(score) AS best_score
             FROM dungeon_state WHERE ended_at IS NOT NULL
             GROUP BY user_id, dungeon_id
           ) db ON db.user_id = p.user_id
           LEFT JOIN (
             SELECT user_id, SUM(damage) AS total_damage FROM damage GROUP BY user_id
           ) od ON od.user_id = p.user_id
           WHERE (%s IS NULL OR pc.class_key = LOWER(%s))
           GROUP BY p.user_id, p.name, p.level, p.xp, cd.name, pc.class_key
           ORDER BY score DESC, p.level DESC LIMIT 100""",
        (cls, cls),
    )
    cmap = cosmetics_map([int(r["id"]) for r in rows])
    for row in rows:
        c = cmap.get(row["id"], {})
        row["accent"] = ACCENTS.get(row["class"], "#5cc0b6")
        row["avatar_url"] = c.get("avatar_url")
        row["avatar_frame"] = c.get("avatar_frame") or c.get("profile_border")
        row["ranking_background"] = c.get("ranking_background")
        row["ranking_border"] = c.get("ranking_border")
        row["name_color"] = c.get("name_color")
        row["title"] = c.get("title")
    return rows


@app.get("/api/players/{pid}")
def player(pid: int):
    rows = q(
        """SELECT CAST(p.user_id AS CHAR) AS id, p.name, p.level, p.xp, p.stamina, p.hp,
                  pc.class_key, COALESCE(cd.name,
                    CONCAT(UPPER(LEFT(pc.class_key, 1)), SUBSTRING(pc.class_key, 2))) AS class,
                  cd.emoji AS class_emoji, cd.description AS class_description
           FROM players p
           LEFT JOIN player_classes pc ON pc.user_id = p.user_id
           LEFT JOIN class_data cd ON cd.class_key = pc.class_key
           WHERE p.user_id = %s""",
        (pid,),
    )
    if not rows:
        raise HTTPException(404, "Player not found")
    p = rows[0]
    p["name"] = p["name"] or display_name(pid)
    p["hp_max"] = 100  # Current configured dungeon player HP.
    p["stamina_max"] = MAX_STAMINA
    p["xp_next"] = XP_REQUIREMENTS.get(int(p["level"]), 0)

    custom = cosmetics_for(pid)
    best = best_dungeon_scores(pid)
    total_score = dungeon_total(best)
    dungeon_rank_rows = q(
        """SELECT COUNT(*) + 1 AS r FROM (
             SELECT user_id, SUM(best_score) AS total FROM (
               SELECT user_id, dungeon_id, MAX(score) AS best_score
               FROM dungeon_state WHERE ended_at IS NOT NULL
               GROUP BY user_id, dungeon_id
             ) per_dungeon GROUP BY user_id HAVING total > %s
           ) ranked""",
        (total_score,),
    )
    damage_rows = q("SELECT COALESCE(SUM(damage), 0) AS total FROM damage WHERE user_id=%s", (pid,))
    monster_rows = q("SELECT COUNT(DISTINCT mob_message_id) AS total FROM damage WHERE user_id=%s", (pid,))
    boss_rows = q("SELECT COUNT(*) AS total FROM boss_kills WHERE user_id=%s", (pid,))
    world_score = float(damage_rows[0]["total"] or 0)
    world_rank_rows = q(
        """SELECT COUNT(*) + 1 AS r FROM (
             SELECT user_id, SUM(damage) AS total FROM damage
             GROUP BY user_id HAVING total > %s
           ) ranked""",
        (world_score,),
    )
    dungeon_stats = q(
        """SELECT COUNT(*) AS runs,
                  SUM(CASE WHEN boss_current_hp <= 0 THEN 1 ELSE 0 END) AS clears,
                  COUNT(DISTINCT CASE WHEN boss_current_hp <= 0 THEN dungeon_id END) AS unique_dungeons,
                  COALESCE(SUM(score), 0) AS total_score
           FROM dungeon_state WHERE user_id=%s AND ended_at IS NOT NULL""",
        (pid,),
    )[0]
    log_stats = q(
        """SELECT COALESCE(SUM(dmg_dealt), 0) AS damage_dealt,
                  COALESCE(SUM(dmg_taken), 0) AS damage_taken,
                  COALESCE(SUM(healed), 0) AS healed,
                  COUNT(DISTINCT run_id) AS logged_runs
           FROM dungeon_log WHERE user_id=%s""",
        (pid,),
    )[0]
    runs = q(
        """SELECT d.name AS dungeon, d.emoji, r.score, r.round AS rounds_used,
                  r.player_current_hp AS hp_left, r.status AS outcome, r.ended_at AS finished_at,
                  r.boss_current_hp <= 0 AS cleared
           FROM dungeon_state r
           JOIN dcfg_dungeons d ON d.dungeon_id = r.dungeon_id
           WHERE r.user_id=%s AND r.ended_at IS NOT NULL
           ORDER BY r.ended_at DESC LIMIT 15""",
        (pid,),
    )
    equipped = q(
        """SELECT t.id, t.strongest_stat, t.stat1name, t.stat1value,
                  t.stat2name, t.stat2value, t.stat3name, t.stat3value
           FROM equipped_trinkets e
           JOIN trinket_inventory t ON t.id=e.trinket_id AND t.user_id=e.user_id
           WHERE e.user_id=%s LIMIT 1""",
        (pid,),
    )
    trinkets = []
    if equipped:
        item = equipped[0]
        for i in range(1, 4):
            name, value = item.get(f"stat{i}name"), item.get(f"stat{i}value")
            if name and value is not None:
                trinkets.append({"stat": name, "value": value})
        custom["equipped_trinket"] = item.get("strongest_stat") or "Equipped Trinket"
    else:
        custom["equipped_trinket"] = None

    stats = {
        "open_world_damage": world_score,
        "open_world_monsters": monster_rows[0]["total"],
        "open_world_bosses": boss_rows[0]["total"],
        "monsters_killed": monster_rows[0]["total"],
        "total_damage": world_score + float(log_stats["damage_dealt"] or 0),
        "unique_bosses_killed": boss_rows[0]["total"],
        "dungeon_runs": dungeon_stats["runs"] or 0,
        "dungeon_clears": dungeon_stats["clears"] or 0,
        "unique_dungeons_cleared": dungeon_stats["unique_dungeons"] or 0,
        "dungeon_damage_dealt": log_stats["damage_dealt"],
        "dungeon_damage_taken": log_stats["damage_taken"],
        "dungeon_healing": log_stats["healed"],
    }
    return {
        "player": p,
        "custom": custom,
        "stats": stats,
        "skills": [],
        "trinkets": trinkets,
        "best": best,
        "runs": runs,
        "total_score": total_score,
        "rank": dungeon_rank_rows[0]["r"],
        "open_world_rank": world_rank_rows[0]["r"],
    }


@app.get("/api/dungeons")
def dungeons():
    rows = q(
        """SELECT r.dungeon_id, d.name AS dungeon, d.emoji, d.description, d.boss_name,
                  CAST(p.user_id AS CHAR) AS id,
                  COALESCE(NULLIF(p.name, ''), CONCAT('Player ', RIGHT(CAST(p.user_id AS CHAR), 4))) AS name,
                  COALESCE(cd.name, CONCAT(UPPER(LEFT(pc.class_key, 1)), SUBSTRING(pc.class_key, 2))) AS class,
                  MAX(r.score) AS score
           FROM dungeon_state r
           JOIN players p ON p.user_id = r.user_id
           JOIN dcfg_dungeons d ON d.dungeon_id = r.dungeon_id
           LEFT JOIN player_classes pc ON pc.user_id = p.user_id
           LEFT JOIN class_data cd ON cd.class_key = pc.class_key
           WHERE r.ended_at IS NOT NULL
           GROUP BY r.dungeon_id, d.name, d.emoji, d.description, d.boss_name,
                    p.user_id, p.name, cd.name, pc.class_key
           ORDER BY d.name, score DESC"""
    )
    out = {}
    for row in rows:
        board = out.setdefault(row["dungeon"], [])
        if len(board) < 10:
            board.append(row)
    return out


# Serve the website. Keep this LAST so /api routes win.
app.mount("/", StaticFiles(directory=os.path.join(os.path.dirname(__file__), "static"), html=True), name="static")
