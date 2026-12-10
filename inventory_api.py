import hashlib
import logging
import os
from typing import List, Optional

import pymysql
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field
from pymysql.cursors import DictCursor

RECYCLE_DUST = 20

router = APIRouter(prefix="/api/inventory")


def _conn():
    return pymysql.connect(
        host=os.getenv("DB_HOST", "localhost"),
        user=os.getenv("DB_USER", "whale"),
        password=os.getenv("DB_PASS", ""),
        database=os.getenv("DB_NAME", "whalehammer"),
        charset="utf8mb4",
        cursorclass=DictCursor,
    )


def _q(sql, args=()):
    conn = _conn()
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            return cur.fetchall()
    finally:
        conn.close()


def auth(authorization: Optional[str]) -> int:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    token = authorization[7:].strip()
    h = hashlib.sha256(token.encode()).hexdigest()
    rows = _q("SELECT user_id FROM web_tokens WHERE token_hash=%s AND expires_at > NOW()", (h,))
    if not rows:
        raise HTTPException(401, "Token invalid or expired")
    return int(rows[0]["user_id"])


@router.get("")
def get_inventory(authorization: Optional[str] = Header(None)):
    uid = auth(authorization)
    meta = {r["stat"]: r for r in _q("SELECT stat, name, unit FROM stat_data")}
    rows = _q(
        """SELECT inv.id, inv.strongest_stat, dat.emoji, inv.favourite,
                  inv.stat1name, inv.stat1value, inv.stat2name, inv.stat2value,
                  inv.stat3name, inv.stat3value,
                  (e.trinket_id IS NOT NULL) AS equipped
           FROM trinket_inventory inv
           LEFT JOIN trinket_data dat ON dat.stat = inv.strongest_stat
           LEFT JOIN equipped_trinkets e ON e.trinket_id = inv.id AND e.user_id = inv.user_id
           WHERE inv.user_id = %s AND inv.active = 1
           ORDER BY inv.favourite DESC, inv.created_at DESC, inv.id DESC""",
        (uid,),
    )
    trinkets = []
    for r in rows:
        stats = []
        for i in (1, 2, 3):
            key, val = r[f"stat{i}name"], r[f"stat{i}value"]
            if key and val is not None:
                m = meta.get(key, {})
                stats.append({"key": key, "name": m.get("name") or key,
                              "unit": m.get("unit") or "", "value": float(val)})
        trinkets.append({"id": r["id"], "emoji": r["emoji"], "equipped": bool(r["equipped"]),
                         "favourite": bool(r["favourite"]),
                         "strongest": r["strongest_stat"], "stats": stats})
    dust = _q("SELECT dust FROM currency_inventory WHERE user_id=%s", (uid,))
    return {"trinkets": trinkets, "dust": float(dust[0]["dust"]) if dust else 0,
            "recycle_dust": RECYCLE_DUST}


class RecycleBody(BaseModel):
    ids: List[int] = Field(..., min_length=1, max_length=500)


@router.post("/recycle")
def recycle(body: RecycleBody, authorization: Optional[str] = Header(None)):
    uid = auth(authorization)
    ids = list(set(body.ids))
    conn = _conn()
    try:
        with conn.cursor() as cur:
            # equipped trinkets are read separately so the lock only touches trinket_inventory
            cur.execute("SELECT trinket_id FROM equipped_trinkets WHERE user_id=%s", (uid,))
            equipped = {r["trinket_id"] for r in cur.fetchall()}
            want = [i for i in ids if i not in equipped]
            recycled = 0
            if want:
                m2 = ",".join(["%s"] * len(want))
                # favourites are never recycled
                cur.execute(
                    f"""SELECT id FROM trinket_inventory
                        WHERE user_id=%s AND active=1 AND favourite=0 AND id IN ({m2}) FOR UPDATE""",
                    (uid, *want),
                )
                ok = [r["id"] for r in cur.fetchall()]
                if ok:
                    m3 = ",".join(["%s"] * len(ok))
                    cur.execute(
                        f"UPDATE trinket_inventory SET active=0 WHERE user_id=%s AND active=1 AND favourite=0 AND id IN ({m3})",
                        (uid, *ok),
                    )
                    recycled = cur.rowcount
                    gained = recycled * RECYCLE_DUST
                    if gained:
                        cur.execute(
                            """INSERT INTO currency_inventory (user_id, dust) VALUES (%s, %s)
                               ON DUPLICATE KEY UPDATE dust = dust + %s""",
                            (uid, gained, gained),
                        )
        conn.commit()
    except Exception:
        conn.rollback()
        logging.exception("recycle failed")
        raise HTTPException(500, "Could not recycle trinkets")
    finally:
        conn.close()
    return {"recycled": recycled, "skipped": len(ids) - recycled,
            "dust_gained": recycled * RECYCLE_DUST}


class FavBody(BaseModel):
    ids: List[int] = Field(..., min_length=1, max_length=500)
    favourite: bool


@router.post("/favourite")
def set_favourite(body: FavBody, authorization: Optional[str] = Header(None)):
    uid = auth(authorization)
    ids = list(set(body.ids))
    marks = ",".join(["%s"] * len(ids))
    conn = _conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"UPDATE trinket_inventory SET favourite=%s WHERE user_id=%s AND active=1 AND id IN ({marks})",
                (1 if body.favourite else 0, uid, *ids),
            )
            n = cur.rowcount
        conn.commit()
    except Exception:
        conn.rollback()
        logging.exception("favourite failed")
        raise HTTPException(500, "Could not update favourites")
    finally:
        conn.close()
    return {"updated": n}