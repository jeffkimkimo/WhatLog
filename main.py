import os
import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote
from uuid import uuid4

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()

TMDB_API_KEY = os.getenv("TMDB_API_KEY", "").strip()
if not TMDB_API_KEY:
    TMDB_API_KEY = "475fcb9fd1e90f52c4e296663c9095cf"

HARPERDB_URL = os.getenv("HARPERDB_URL", "").strip().rstrip("/")
HARPERDB_USERNAME = os.getenv("HARPERDB_USERNAME", "").strip()
HARPERDB_PASSWORD = os.getenv("HARPERDB_PASSWORD", "").strip()

DB_SCHEMA = os.getenv("HARPERDB_SCHEMA", "whatreview")
WATCHES_TABLE = "watches"
WATCHLIST_TABLE = "watchlist"
SONG_LOGS_TABLE = "song_logs"
LISTENLIST_SONGS_TABLE = "listenlist_songs"
BOOK_LOGS_TABLE = "book_logs"
BOOKLIST_TABLE = "booklist"

OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
SHAZAM_API_KEY = os.getenv("SHAZAM_API_KEY", "").strip()
SHAZAM_BASE_URL = os.getenv("SHAZAM_BASE_URL", "https://shazam-api.com/api").strip().rstrip("/")
LASTFM_API_KEY = os.getenv("LASTFM_API_KEY", "").strip()
try:
    from personal import SHAZAM_API_KEY as _PERSONAL_SHAZAM_KEY  # type: ignore
    from personal import SHAZAM_BASE_URL as _PERSONAL_SHAZAM_URL  # type: ignore
except Exception:
    _PERSONAL_SHAZAM_KEY = ""
    _PERSONAL_SHAZAM_URL = ""
if not SHAZAM_API_KEY:
    SHAZAM_API_KEY = str(_PERSONAL_SHAZAM_KEY or "").strip()
if not SHAZAM_BASE_URL and _PERSONAL_SHAZAM_URL:
    SHAZAM_BASE_URL = str(_PERSONAL_SHAZAM_URL).strip().rstrip("/")
MUSICBRAINZ_URL = "https://musicbrainz.org/ws/2"

app = FastAPI(title="WhatReview API", version="0.3.1")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class WatchPayload(BaseModel):
    tmdb_id: int
    tmdb_title: Optional[str] = Field(default=None, max_length=300)
    poster_path: Optional[str] = Field(default=None, max_length=300)
    watched_at: datetime


class RecommendPayload(BaseModel):
    prompt: Optional[str] = None


class WatchlistPayload(BaseModel):
    tmdb_id: int
    tmdb_title: Optional[str] = Field(default=None, max_length=300)
    poster_path: Optional[str] = Field(default=None, max_length=300)


class SongLogPayload(BaseModel):
    track: str = Field(max_length=300)
    artist: str = Field(max_length=300)
    image_url: Optional[str] = Field(default=None, max_length=500)
    listened_at: Optional[datetime] = None


class ListenlistSongPayload(BaseModel):
    track: str = Field(max_length=300)
    artist: str = Field(max_length=300)
    image_url: Optional[str] = Field(default=None, max_length=500)


class BookLogPayload(BaseModel):
    ol_key: str = Field(max_length=120)
    title: str = Field(max_length=300)
    author: Optional[str] = Field(default=None, max_length=300)
    cover_id: Optional[int] = None


class BooklistPayload(BaseModel):
    ol_key: str = Field(max_length=120)
    title: str = Field(max_length=300)
    author: Optional[str] = Field(default=None, max_length=300)
    cover_id: Optional[int] = None

def _require_env() -> None:
    missing = []
    for key in ("HARPERDB_URL", "HARPERDB_USERNAME", "HARPERDB_PASSWORD"):
        if not os.getenv(key):
            missing.append(key)
    if missing:
        raise RuntimeError(f"Missing required env vars: {', '.join(missing)}")


def _basic_auth_header(username: str, password: str) -> str:
    import base64

    token = base64.b64encode(f"{username}:{password}".encode("utf-8")).decode("utf-8")
    return f"Basic {token}"


async def _harperdb_request(payload: Dict[str, Any]) -> Any:
    if not HARPERDB_URL:
        raise HTTPException(status_code=500, detail="HARPERDB_URL is not set")

    headers = {
        "Content-Type": "application/json",
        "Authorization": _basic_auth_header(HARPERDB_USERNAME, HARPERDB_PASSWORD),
    }

    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(f"{HARPERDB_URL}/", json=payload, headers=headers)

    if response.status_code != 200:
        detail = f"HarperDB error {response.status_code}"
        try:
            detail = f"{detail}: {response.text}"
        except Exception:
            pass
        raise HTTPException(status_code=500, detail=detail)

    data = response.json()
    if isinstance(data, dict) and data.get("error"):
        raise HTTPException(status_code=500, detail=data["error"])
    return data


async def _ensure_schema() -> None:
    await _harperdb_request({"operation": "create_schema", "schema": DB_SCHEMA})


async def _ensure_table(table: str, hash_attribute: str) -> None:
    await _harperdb_request(
        {
            "operation": "create_table",
            "schema": DB_SCHEMA,
            "table": table,
            "hash_attribute": hash_attribute,
        }
    )



async def _exists_by_tmdb(table: str, tmdb_id: int) -> bool:
    result = await _harperdb_request(
        {
            "operation": "search_by_value",
            "schema": DB_SCHEMA,
            "table": table,
            "search_attribute": "tmdb_id",
            "search_value": tmdb_id,
        }
    )
    return bool(result)


async def _exists_by_song(table: str, track: str, artist: str) -> bool:
    safe_track = track.replace("'", "''")
    safe_artist = artist.replace("'", "''")
    try:
        result = await _harperdb_request(
            {
                "operation": "sql",
                "sql": (
                    f"SELECT id FROM {DB_SCHEMA}.{table} "
                    f"WHERE track = '{safe_track}' AND artist = '{safe_artist}' LIMIT 1"
                ),
            }
        )
        return bool(result)
    except HTTPException as exc:
        detail = str(exc.detail or "")
        if "unknown column" in detail.lower():
            # Table is new and doesn't have track/artist columns yet.
            return False
        raise


async def _exists_by_book(table: str, ol_key: str) -> bool:
    try:
        result = await _harperdb_request(
            {
                "operation": "search_by_value",
                "schema": DB_SCHEMA,
                "table": table,
                "search_attribute": "ol_key",
                "search_value": ol_key,
            }
        )
        return bool(result)
    except HTTPException as exc:
        detail = str(exc.detail or "")
        if "unknown attribute" in detail.lower() or "unknown column" in detail.lower():
            # Table exists but doesn't have ol_key yet.
            return False
        raise

_song_tables_ready = False


async def _init_db() -> None:
    try:
        await _ensure_schema()
    except HTTPException:
        pass
    for table in (
        WATCHES_TABLE,
        WATCHLIST_TABLE,
        SONG_LOGS_TABLE,
        LISTENLIST_SONGS_TABLE,
        BOOK_LOGS_TABLE,
        BOOKLIST_TABLE,
    ):
        try:
            await _ensure_table(table, "id")
        except HTTPException:
            pass


async def _ensure_song_tables() -> None:
    global _song_tables_ready
    if _song_tables_ready:
        return
    try:
        await _ensure_schema()
    except HTTPException:
        pass
    for table in (SONG_LOGS_TABLE, LISTENLIST_SONGS_TABLE):
        try:
            await _ensure_table(table, "id")
        except HTTPException:
            pass
    _song_tables_ready = True


@app.on_event("startup")
async def on_startup() -> None:
    _require_env()
    await _init_db()



async def _ollama_chat(prompt: str) -> str:
    payload = {
        "model": OLLAMA_MODEL,
        "messages": [
            {"role": "system", "content": "You are MovieBuddy, a friendly movie recommender. Only recommend movies, never TV shows. Give concise, specific picks."},
            {"role": "user", "content": prompt},
        ],
        "stream": False,
    }
    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(f"{OLLAMA_URL}/api/chat", json=payload)
    if response.status_code != 200:
        raise HTTPException(status_code=500, detail="Ollama request failed")
    data = response.json()
    return data.get("message", {}).get("content", "")




@app.get("/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}




def _filter_adult_results(data: Dict[str, Any]) -> Dict[str, Any]:
    results = data.get("results")
    if isinstance(results, list):
        data = {**data, "results": [item for item in results if not item.get("adult")]}
    return data




def _filter_adult_people(data: Dict[str, Any]) -> Dict[str, Any]:
    results = data.get("results")
    if not isinstance(results, list):
        return data
    filtered = []
    for person in results:
        if person.get("adult"):
            continue
        known_for = person.get("known_for") or []
        if any(item.get("adult") for item in known_for if isinstance(item, dict)):
            continue
        filtered.append(person)
    return {**data, "results": filtered}


def _filter_adult_list(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [item for item in items if not item.get("adult")]


async def _tmdb_get(path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if not TMDB_API_KEY:
        raise HTTPException(status_code=500, detail="TMDB_API_KEY is not set")
    url = f"https://api.themoviedb.org/3{path}"
    query = {"api_key": TMDB_API_KEY}
    if params:
        query.update(params)
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.get(url, params=query)
    if response.status_code != 200:
        raise HTTPException(status_code=500, detail="TMDB request failed")
    return response.json()


async def _openlibrary_get(path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    url = f"https://openlibrary.org{path}"
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.get(url, params=params)
    if response.status_code != 200:
        raise HTTPException(status_code=500, detail="Open Library request failed")
    return response.json()


async def _musicbrainz_get(path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    url = f"{MUSICBRAINZ_URL}{path}"
    query = {"fmt": "json"}
    if params:
        query.update(params)
    headers = {
        "User-Agent": "whatreview/0.1 (https://github.com/whatreview)",
        "Accept": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.get(url, params=query, headers=headers)
    except httpx.RequestError:
        raise HTTPException(status_code=503, detail="MusicBrainz unavailable")
    if response.status_code != 200:
        raise HTTPException(status_code=500, detail="MusicBrainz request failed")
    return response.json()


async def _wikidata_get(entity_id: str) -> Dict[str, Any]:
    url = f"https://www.wikidata.org/wiki/Special:EntityData/{entity_id}.json"
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.get(url)
    except httpx.RequestError:
        raise HTTPException(status_code=503, detail="Wikidata unavailable")
    if response.status_code != 200:
        raise HTTPException(status_code=500, detail="Wikidata request failed")
    return response.json()


async def _musicbrainz_artist_image_url(artist_id: str) -> Optional[str]:
    data = await _musicbrainz_get(f"/artist/{artist_id}", {"inc": "url-rels"})
    relations = data.get("relations", []) if isinstance(data, dict) else []
    for relation in relations:
        if relation.get("type") == "image":
            resource = relation.get("url", {}).get("resource")
            if resource:
                return resource
    wikidata_id = None
    for relation in relations:
        if relation.get("type") == "wikidata":
            resource = relation.get("url", {}).get("resource", "")
            if resource:
                wikidata_id = resource.rsplit("/", 1)[-1]
                break
    if not wikidata_id:
        return None
    data = await _wikidata_get(wikidata_id)
    entity = data.get("entities", {}).get(wikidata_id, {})
    claims = entity.get("claims", {})
    images = claims.get("P18", [])
    if not images:
        return None
    filename = images[0].get("mainsnak", {}).get("datavalue", {}).get("value")
    if not filename:
        return None
    return f"https://commons.wikimedia.org/wiki/Special:FilePath/{quote(filename)}?width=600"


async def _lastfm_track_image(track: str, artist: str) -> Optional[str]:
    if not LASTFM_API_KEY:
        return None
    params = {
        "method": "track.getInfo",
        "track": track,
        "artist": artist,
        "autocorrect": 1,
        "api_key": LASTFM_API_KEY,
        "format": "json",
    }
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get("https://ws.audioscrobbler.com/2.0/", params=params)
    except httpx.RequestError:
        return None
    if response.status_code != 200:
        return None
    data = response.json()
    images = data.get("track", {}).get("album", {}).get("image", [])
    for size in ("extralarge", "large", "medium"):
        for item in images:
            if item.get("size") == size and item.get("#text"):
                return item["#text"]
    for item in images:
        if item.get("#text"):
            return item["#text"]
    return None

@app.get("/tmdb/search")
async def tmdb_search(query: str) -> Dict[str, Any]:
    return _filter_adult_results(await _tmdb_get("/search/movie", {"query": query, "include_adult": False}))


@app.get("/tmdb/search/person")
async def tmdb_search_person(query: str) -> Dict[str, Any]:
    return _filter_adult_people(await _tmdb_get("/search/person", {"query": query, "include_adult": False}))


@app.get("/tmdb/movie/{movie_id}")
async def tmdb_movie(movie_id: int) -> Dict[str, Any]:
    return await _tmdb_get(f"/movie/{movie_id}")


@app.get("/tmdb/credits/{movie_id}")
async def tmdb_credits(movie_id: int) -> Dict[str, Any]:
    return await _tmdb_get(f"/movie/{movie_id}/credits")


@app.get("/tmdb/videos/{movie_id}")
async def tmdb_videos(movie_id: int) -> Dict[str, Any]:
    return await _tmdb_get(f"/movie/{movie_id}/videos")


@app.get("/tmdb/person/{person_id}")
async def tmdb_person(person_id: int) -> Dict[str, Any]:
    data = await _tmdb_get(f"/person/{person_id}")
    if data.get("adult"):
        raise HTTPException(status_code=404, detail="Person not found")
    return data


@app.get("/tmdb/person/{person_id}/movie_credits")
async def tmdb_person_credits(person_id: int) -> Dict[str, Any]:
    data = await _tmdb_get(f"/person/{person_id}/movie_credits")
    data["cast"] = _filter_adult_list(data.get("cast", []))
    data["crew"] = _filter_adult_list(data.get("crew", []))
    return data


@app.get("/tmdb/trending")
async def tmdb_trending() -> Dict[str, Any]:
    return _filter_adult_results(await _tmdb_get("/trending/movie/week"))


@app.get("/tmdb/top")
async def tmdb_top() -> Dict[str, Any]:
    return _filter_adult_results(await _tmdb_get("/movie/top_rated"))


@app.get("/tmdb/trending-people")
async def tmdb_trending_people() -> Dict[str, Any]:
    return _filter_adult_people(await _tmdb_get("/trending/person/week"))


@app.get("/openlibrary/search")
async def openlibrary_search(query: str) -> Dict[str, Any]:
    return await _openlibrary_get("/search.json", {"q": query})


@app.get("/openlibrary/works/{work_id}")
async def openlibrary_work(work_id: str) -> Dict[str, Any]:
    return await _openlibrary_get(f"/works/{work_id}.json")


@app.get("/openlibrary/subject/{subject}")
async def openlibrary_subject(subject: str, limit: int = 12) -> Dict[str, Any]:
    return await _openlibrary_get(f"/subjects/{subject}.json", {"limit": limit})


@app.get("/openlibrary/trending/{window}")
async def openlibrary_trending(window: str) -> Dict[str, Any]:
    window = window.lower()
    if window not in {"daily", "weekly", "monthly"}:
        raise HTTPException(status_code=400, detail="Invalid trending window")
    return await _openlibrary_get(f"/trending/{window}.json")


@app.get("/musicbrainz/artist/{artist_id}/recordings/count")
async def musicbrainz_artist_recordings_count(artist_id: str) -> Dict[str, Any]:
    try:
        data = await _musicbrainz_get("/recording", {"artist": artist_id, "limit": 1})
        return {"count": data.get("count", 0)}
    except HTTPException as exc:
        if exc.status_code in {400, 404, 429, 500, 503}:
            return {"count": 0}
        raise


@app.get("/musicbrainz/artist/{artist_id}/image")
async def musicbrainz_artist_image(artist_id: str) -> Dict[str, Any]:
    try:
        image_url = await _musicbrainz_artist_image_url(artist_id)
        return {"image_url": image_url or ""}
    except HTTPException as exc:
        if exc.status_code in {400, 404, 429, 500, 503}:
            return {"image_url": ""}
        raise


async def _shazam_recognize(file: Optional[UploadFile], url: Optional[str]) -> Dict[str, Any]:
    if not SHAZAM_API_KEY:
        raise HTTPException(status_code=500, detail="SHAZAM_API_KEY is not set")
    if not file and not url:
        raise HTTPException(status_code=400, detail="Audio file or URL required")

    headers = {"Authorization": f"Bearer {SHAZAM_API_KEY}"}
    data = None
    files = None
    if file:
        content = await file.read()
        files = {"file": (file.filename or "audio.webm", content, file.content_type or "audio/webm")}
    else:
        data = {"url": url}

    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.post(f"{SHAZAM_BASE_URL}/recognize", headers=headers, data=data, files=files)

    if response.status_code != 200:
        detail = "Shazam recognize failed"
        try:
            detail = response.json().get("detail") or response.text or detail
        except Exception:
            pass
        status = response.status_code
        if status in {400, 401, 403, 413}:
            raise HTTPException(status_code=status, detail=detail)
        raise HTTPException(status_code=500, detail=detail)
    return response.json()


async def _shazam_poll(uuid: str, max_attempts: int = 10, delay_seconds: float = 2.5) -> Dict[str, Any]:
    headers = {"Authorization": f"Bearer {SHAZAM_API_KEY}"}
    async with httpx.AsyncClient(timeout=30) as client:
        for _ in range(max_attempts):
            response = await client.post(f"{SHAZAM_BASE_URL}/results/{uuid}", headers=headers)
            if response.status_code != 200:
                raise HTTPException(status_code=500, detail="Shazam results failed")
            data = response.json()
            if data.get("status") == "completed":
                return data
            await asyncio.sleep(delay_seconds)
    return {"status": "processing", "results": []}



@app.get("/openlibrary/authors/{author_id}")
async def openlibrary_author(author_id: str) -> Dict[str, Any]:
    return await _openlibrary_get(f"/authors/{author_id}.json")


@app.get("/openlibrary/authors/{author_id}/works")
async def openlibrary_author_works(author_id: str, limit: int = 12) -> Dict[str, Any]:
    return await _openlibrary_get(f"/authors/{author_id}/works.json", {"limit": limit})


@app.post("/watches")
async def create_watch(payload: WatchPayload) -> Dict[str, str]:
    if await _exists_by_tmdb(WATCHES_TABLE, payload.tmdb_id):
        raise HTTPException(status_code=409, detail="Movie already logged")

    now = datetime.now(timezone.utc)
    watch_id = str(uuid4())

    await _harperdb_request(
        {
            "operation": "insert",
            "schema": DB_SCHEMA,
            "table": WATCHES_TABLE,
            "records": [
                {
                    "id": watch_id,
                    "tmdb_id": payload.tmdb_id,
                    "tmdb_title": payload.tmdb_title,
                    "poster_path": payload.poster_path,
                    "watched_at": payload.watched_at.isoformat(),
                    "created_at": now.isoformat(),
                }
            ],
        }
    )
    return {"id": watch_id}


@app.get("/watches")
async def list_watches() -> List[Dict[str, Any]]:
    result = await _harperdb_request(
        {
            "operation": "sql",
            "sql": f"SELECT * FROM {DB_SCHEMA}.{WATCHES_TABLE} ORDER BY watched_at DESC",
        }
    )
    return result


@app.delete("/watches/{watch_id}")
async def delete_watch(watch_id: str) -> Dict[str, str]:
    await _harperdb_request(
        {
            "operation": "delete",
            "schema": DB_SCHEMA,
            "table": WATCHES_TABLE,
            "hash_values": [watch_id],
        }
    )
    return {"status": "deleted"}


@app.post("/watchlist")
async def create_watchlist(payload: WatchlistPayload) -> Dict[str, str]:
    if await _exists_by_tmdb(WATCHLIST_TABLE, payload.tmdb_id):
        raise HTTPException(status_code=409, detail="Already in watchlist")
    if await _exists_by_tmdb(WATCHES_TABLE, payload.tmdb_id):
        raise HTTPException(status_code=409, detail="Movie already logged")

    now = datetime.now(timezone.utc)
    item_id = str(uuid4())

    await _harperdb_request(
        {
            "operation": "insert",
            "schema": DB_SCHEMA,
            "table": WATCHLIST_TABLE,
            "records": [
                {
                    "id": item_id,
                    "tmdb_id": payload.tmdb_id,
                    "tmdb_title": payload.tmdb_title,
                    "poster_path": payload.poster_path,
                    "added_at": now.isoformat(),
                }
            ],
        }
    )
    return {"id": item_id}


@app.get("/watchlist")
async def list_watchlist() -> List[Dict[str, Any]]:
    result = await _harperdb_request(
        {
            "operation": "sql",
            "sql": f"SELECT * FROM {DB_SCHEMA}.{WATCHLIST_TABLE} ORDER BY added_at DESC",
        }
    )
    return result


@app.delete("/watchlist/{item_id}")
async def delete_watchlist(item_id: str) -> Dict[str, str]:
    await _harperdb_request(
        {
            "operation": "delete",
            "schema": DB_SCHEMA,
            "table": WATCHLIST_TABLE,
            "hash_values": [item_id],
        }
    )
    return {"status": "deleted"}


@app.post("/song-logs")
async def create_song_log(payload: SongLogPayload) -> Dict[str, str]:
    await _ensure_song_tables()
    if await _exists_by_song(SONG_LOGS_TABLE, payload.track, payload.artist):
        raise HTTPException(status_code=409, detail="Song already logged")

    now = datetime.now(timezone.utc)
    listened_at = payload.listened_at or now
    log_id = str(uuid4())

    await _harperdb_request(
        {
            "operation": "insert",
            "schema": DB_SCHEMA,
            "table": SONG_LOGS_TABLE,
            "records": [
                {
                    "id": log_id,
                    "track": payload.track,
                    "artist": payload.artist,
                    "image_url": payload.image_url,
                    "listened_at": listened_at.isoformat(),
                    "created_at": now.isoformat(),
                }
            ],
        }
    )
    return {"id": log_id}


@app.get("/song-logs")
async def list_song_logs() -> List[Dict[str, Any]]:
    await _ensure_song_tables()
    result = await _harperdb_request(
        {
            "operation": "sql",
            "sql": f"SELECT * FROM {DB_SCHEMA}.{SONG_LOGS_TABLE} ORDER BY __createdtime__ DESC",
        }
    )
    return result


@app.delete("/song-logs/{log_id}")
async def delete_song_log(log_id: str) -> Dict[str, str]:
    await _ensure_song_tables()
    await _harperdb_request(
        {
            "operation": "delete",
            "schema": DB_SCHEMA,
            "table": SONG_LOGS_TABLE,
            "hash_values": [log_id],
        }
    )
    return {"status": "deleted"}


@app.post("/listenlist-songs")
async def create_listenlist_song(payload: ListenlistSongPayload) -> Dict[str, str]:
    await _ensure_song_tables()
    if await _exists_by_song(LISTENLIST_SONGS_TABLE, payload.track, payload.artist):
        raise HTTPException(status_code=409, detail="Already in listenlist")
    if await _exists_by_song(SONG_LOGS_TABLE, payload.track, payload.artist):
        raise HTTPException(status_code=409, detail="Song already logged")

    now = datetime.now(timezone.utc)
    item_id = str(uuid4())

    await _harperdb_request(
        {
            "operation": "insert",
            "schema": DB_SCHEMA,
            "table": LISTENLIST_SONGS_TABLE,
            "records": [
                {
                    "id": item_id,
                    "track": payload.track,
                    "artist": payload.artist,
                    "image_url": payload.image_url,
                    "added_at": now.isoformat(),
                }
            ],
        }
    )
    return {"id": item_id}


@app.get("/listenlist-songs")
async def list_listenlist_songs() -> List[Dict[str, Any]]:
    await _ensure_song_tables()
    result = await _harperdb_request(
        {
            "operation": "sql",
            "sql": f"SELECT * FROM {DB_SCHEMA}.{LISTENLIST_SONGS_TABLE} ORDER BY __createdtime__ DESC",
        }
    )
    return result


@app.delete("/listenlist-songs/{item_id}")
async def delete_listenlist_song(item_id: str) -> Dict[str, str]:
    await _ensure_song_tables()
    await _harperdb_request(
        {
            "operation": "delete",
            "schema": DB_SCHEMA,
            "table": LISTENLIST_SONGS_TABLE,
            "hash_values": [item_id],
        }
    )
    return {"status": "deleted"}


@app.post("/book-logs")
async def create_book_log(payload: BookLogPayload) -> Dict[str, str]:
    if await _exists_by_book(BOOK_LOGS_TABLE, payload.ol_key):
        raise HTTPException(status_code=409, detail="Book already logged")

    now = datetime.now(timezone.utc)
    log_id = str(uuid4())

    await _harperdb_request(
        {
            "operation": "insert",
            "schema": DB_SCHEMA,
            "table": BOOK_LOGS_TABLE,
            "records": [
                {
                    "id": log_id,
                    "ol_key": payload.ol_key,
                    "title": payload.title,
                    "author": payload.author,
                    "cover_id": payload.cover_id,
                    "created_at": now.isoformat(),
                }
            ],
        }
    )
    return {"id": log_id}


@app.get("/book-logs")
async def list_book_logs() -> List[Dict[str, Any]]:
    result = await _harperdb_request(
        {
            "operation": "sql",
            "sql": f"SELECT * FROM {DB_SCHEMA}.{BOOK_LOGS_TABLE} ORDER BY __createdtime__ DESC",
        }
    )
    return result


@app.delete("/book-logs/{log_id}")
async def delete_book_log(log_id: str) -> Dict[str, str]:
    await _harperdb_request(
        {
            "operation": "delete",
            "schema": DB_SCHEMA,
            "table": BOOK_LOGS_TABLE,
            "hash_values": [log_id],
        }
    )
    return {"status": "deleted"}


@app.post("/booklist")
async def create_booklist(payload: BooklistPayload) -> Dict[str, str]:
    if await _exists_by_book(BOOKLIST_TABLE, payload.ol_key):
        raise HTTPException(status_code=409, detail="Already in booklist")
    if await _exists_by_book(BOOK_LOGS_TABLE, payload.ol_key):
        raise HTTPException(status_code=409, detail="Book already logged")

    now = datetime.now(timezone.utc)
    item_id = str(uuid4())

    await _harperdb_request(
        {
            "operation": "insert",
            "schema": DB_SCHEMA,
            "table": BOOKLIST_TABLE,
            "records": [
                {
                    "id": item_id,
                    "ol_key": payload.ol_key,
                    "title": payload.title,
                    "author": payload.author,
                    "cover_id": payload.cover_id,
                    "added_at": now.isoformat(),
                }
            ],
        }
    )
    return {"id": item_id}


@app.get("/booklist")
async def list_booklist() -> List[Dict[str, Any]]:
    result = await _harperdb_request(
        {
            "operation": "sql",
            "sql": f"SELECT * FROM {DB_SCHEMA}.{BOOKLIST_TABLE} ORDER BY added_at DESC",
        }
    )
    return result


@app.delete("/booklist/{item_id}")
async def delete_booklist(item_id: str) -> Dict[str, str]:
    await _harperdb_request(
        {
            "operation": "delete",
            "schema": DB_SCHEMA,
            "table": BOOKLIST_TABLE,
            "hash_values": [item_id],
        }
    )
    return {"status": "deleted"}


@app.post("/ai/recommend")
async def ai_recommend(payload: RecommendPayload) -> Dict[str, Any]:
    prompt = (payload.prompt or "").strip()
    search_data = {}
    trending_data = _filter_adult_results(await _tmdb_get("/trending/movie/week"))
    top_data = _filter_adult_results(await _tmdb_get("/movie/top_rated"))
    if prompt:
        search_data = await _tmdb_get("/search/movie", {"query": prompt, "include_adult": False})
        search_data = _filter_adult_results(search_data)
    def _summarize(items):
        lines = []
        for item in (items or [])[:6]:
            title = item.get("title") or "Unknown"
            date = item.get("release_date") or ""
            overview = (item.get("overview") or "").replace("\n", " ")
            if len(overview) > 160:
                overview = overview[:157] + "..."
            lines.append(f"- {title} ({date}): {overview}")
        return "\n".join(lines) if lines else "(none)"
    def _pick_ids(items, limit=3):
        ids = []
        for item in (items or []):
            movie_id = item.get("id")
            if movie_id and movie_id not in ids:
                ids.append(movie_id)
            if len(ids) >= limit:
                break
        return ids
    async def _credits_block(ids):
        lines = []
        for movie_id in ids:
            movie = await _tmdb_get(f"/movie/{movie_id}")
            if movie.get("adult"):
                continue
            credits = await _tmdb_get(f"/movie/{movie_id}/credits")
            director = next((p for p in credits.get("crew", []) if p.get("job") == "Director"), None)
            cast = [p.get("name") for p in credits.get("cast", [])[:4] if p.get("name")]
            title = movie.get("title") or "Unknown"
            director_name = director.get("name") if director else "Unknown"
            cast_str = ", ".join(cast) if cast else "Unknown"
            lines.append(f"- {title} | Director: {director_name} | Cast: {cast_str}")
        return "\n".join(lines) if lines else "(none)"
    search_block = _summarize(search_data.get("results"))
    trending_block = _summarize(trending_data.get("results"))
    top_block = _summarize(top_data.get("results"))
    credit_ids = _pick_ids((search_data.get("results") or []) or (trending_data.get("results") or []))
    credits_block = await _credits_block(credit_ids)
    full_prompt = (
        "You are MovieBuddy. Use the TMDB data below to answer. "
        "Only recommend movies, never TV shows. Provide 5 picks with one-line reasons.\n\n"
        f"User prompt: {prompt or 'any good movies'}\n\n"
        "TMDB search results:\n" + search_block + "\n\n"
        "TMDB trending movies:\n" + trending_block + "\n\n"
        "TMDB top rated movies:\n" + top_block + "\n\n"
        "TMDB credits (director + top cast):\n" + credits_block
    )
    reply = await _ollama_chat(full_prompt)
    return {"reply": reply}


@app.post("/ai/song-recommend")
async def ai_song_recommend(payload: RecommendPayload) -> Dict[str, Any]:
    prompt = (payload.prompt or "").strip()
    full_prompt = (
        "You are SongBuddy, a friendly music recommender. "
        "Recommend songs or artists only, not podcasts. Provide 5 concise picks with one-line reasons.\n\n"
        f"User prompt: {prompt or 'anything good to listen to'}"
    )
    reply = await _ollama_chat(full_prompt)
    return {"reply": reply}


@app.post("/shazam/recognize")
async def shazam_recognize(file: Optional[UploadFile] = File(default=None), url: Optional[str] = Form(default=None)) -> Dict[str, Any]:
    result = await _shazam_recognize(file, url)
    uuid = result.get("uuid")
    if not uuid:
        raise HTTPException(status_code=500, detail="Shazam did not return a UUID")

    data = await _shazam_poll(uuid)
    results = data.get("results") or []
    track = None
    if isinstance(results, list) and results:
        track = results[0].get("track") if isinstance(results[0], dict) else None

    if not track:
        return {"status": data.get("status", "completed"), "track": None, "logged": False}

    title = track.get("title") if isinstance(track, dict) else None
    artist = track.get("subtitle") if isinstance(track, dict) else None
    if not title or not artist:
        return {"status": data.get("status", "completed"), "track": track, "logged": False}

    await _ensure_song_tables()
    image_url = await _lastfm_track_image(title, artist)
    already_logged = await _exists_by_song(SONG_LOGS_TABLE, title, artist)
    logged = False
    if not already_logged:
        now = datetime.now(timezone.utc)
        log_id = str(uuid4())
        await _harperdb_request(
            {
                "operation": "insert",
                "schema": DB_SCHEMA,
                "table": SONG_LOGS_TABLE,
                "records": [
                    {
                        "id": log_id,
                        "track": title,
                        "artist": artist,
                        "image_url": image_url,
                        "listened_at": now.isoformat(),
                        "created_at": now.isoformat(),
                    }
                ],
            }
        )
        logged = True

    return {
        "status": data.get("status", "completed"),
        "track": {**track, "image_url": image_url} if isinstance(track, dict) else track,
        "logged": logged,
        "already_logged": already_logged,
    }


@app.post("/ai/book-recommend")
async def ai_book_recommend(payload: RecommendPayload) -> Dict[str, Any]:
    prompt = (payload.prompt or "").strip()
    full_prompt = (
        "You are BookBuddy, a friendly book recommender. "
        "Recommend books only, not audiobooks. Provide 5 concise picks with one-line reasons.\n\n"
        f"User prompt: {prompt or 'anything good to read'}"
    )
    reply = await _ollama_chat(full_prompt)
    return {"reply": reply}
