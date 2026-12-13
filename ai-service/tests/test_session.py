import asyncio
import pytest

from app import config as cfg
from app import session
from app.session import SessionStore

SID_SHARED = "11111111-1111-4111-8111-111111111111"
SID_OTHER = "22222222-2222-4222-8222-222222222222"


def run(coro):
    return asyncio.run(coro)


async def add_turn(store: SessionStore, key: str, question: str, answer: str, intent: str = "rag"):
    sess = await store.open(key)
    try:
        await sess.add_turn(question, answer, intent=intent)
    finally:
        sess.release()


def test_two_users_with_identical_session_uuid_stay_isolated():
    async def go():
        store = SessionStore()
        key_u1 = session.key_for(SID_SHARED, user_id=10)
        key_u2 = session.key_for(SID_SHARED, user_id=20)
        assert key_u1 != key_u2

        await add_turn(store, key_u1, "Secret of user 10", "Answer for user 10")
        await add_turn(store, key_u2, "Question of user 20", "Answer for user 20")

        s1 = await store.open(key_u1)
        h1 = list(s1.history)
        s1.release()

        s2 = await store.open(key_u2)
        h2 = list(s2.history)
        s2.release()
        return h1, h2

    h1, h2 = run(go())
    assert h1 == [("user", "Secret of user 10"), ("assistant", "Answer for user 10")]
    assert h2 == [("user", "Question of user 20"), ("assistant", "Answer for user 20")]


def test_reset_clears_only_target_session():
    async def go():
        store = SessionStore()
        k1 = session.key_for(SID_SHARED, 10)
        k2 = session.key_for(SID_SHARED, 20)
        await add_turn(store, k1, "q1", "a1")
        await add_turn(store, k2, "q2", "a2")

        s1 = await store.open(k1, reset=True)
        reset_hist = list(s1.history)
        s1.release()

        s1_again = await store.open(k1)
        k1_after = list(s1_again.history)
        s1_again.release()

        s2 = await store.open(k2)
        k2_after = list(s2.history)
        s2.release()
        return reset_hist, k1_after, k2_after

    reset_hist, k1_after, k2_after = run(go())
    assert reset_hist == []
    assert k1_after == []
    assert k2_after == [("user", "q2"), ("assistant", "a2")]


def test_ttl_expiration_evicts_idle_and_expired_sessions(monkeypatch):
    async def go():
        store = SessionStore()
        k_old = session.key_for(SID_SHARED, 10)
        k_other = session.key_for(SID_OTHER, 10)

        await add_turn(store, k_old, "old question", "old answer")
        # Simulate entry sitting idle past SESSION_TTL_S
        store._entries[k_old].used -= cfg.SESSION_TTL_S + 5

        s_other = await store.open(k_other)
        s_other.release()

        in_cache_after_sweep = k_old in store._entries
        s_reopen = await store.open(k_old)
        reopen_hist = list(s_reopen.history)
        s_reopen.release()
        return in_cache_after_sweep, reopen_hist

    in_cache, reopen_hist = run(go())
    assert in_cache is False
    assert reopen_hist == []


def test_ttl_expiration_on_negative_ttl_clears_on_reopen(monkeypatch):
    async def go():
        store = SessionStore()
        k = session.key_for(SID_SHARED, 10)
        await add_turn(store, k, "q", "a")
        monkeypatch.setattr(cfg, "SESSION_TTL_S", -1)
        s = await store.open(k)
        hist = list(s.history)
        s.release()
        return hist

    assert run(go()) == []


def test_lru_evicts_oldest_and_respects_max_turns(monkeypatch):
    monkeypatch.setattr(cfg, "SESSION_MAX_SESSIONS", 2)
    monkeypatch.setattr(cfg, "SESSION_MAX_TURNS", 2)

    async def go():
        store = SessionStore()
        k1 = session.key_for(SID_SHARED, 1)
        k2 = session.key_for(SID_SHARED, 2)
        k3 = session.key_for(SID_SHARED, 3)

        for i in range(4):
            await add_turn(store, k1, f"q{i}", f"a{i}")
        await add_turn(store, k2, "k2q", "k2a")
        # Touch k1 again so k2 becomes least recently used
        await add_turn(store, k1, "q4", "a4")
        await add_turn(store, k3, "k3q", "k3a")

        keys = list(store._entries)
        s1 = await store.open(k1)
        h1 = list(s1.history)
        s1.release()
        return keys, k2, h1

    keys, k2, h1 = run(go())
    assert k2 not in keys
    assert [t for _, t in h1] == ["q3", "a3", "q4", "a4"]


def test_concurrent_requests_on_same_key_serialize():
    events = []

    async def req(store, key, name, delay):
        s = await store.open(key)
        events.append(("enter", name))
        await asyncio.sleep(delay)
        await s.add_turn(name, f"ans:{name}")
        events.append(("exit", name))
        s.release()

    async def go():
        store = SessionStore()
        key = session.key_for(SID_SHARED, 10)
        await asyncio.gather(req(store, key, "first", 0.05), req(store, key, "second", 0.0))
        s = await store.open(key)
        hist = list(s.history)
        s.release()
        return hist

    hist = run(go())
    assert [e[0] for e in events] == ["enter", "exit", "enter", "exit"]
    assert len(hist) == 4


@pytest.mark.parametrize("bad", ["", "not-a-uuid", "../../etc/passwd", None, 123])
def test_parse_id_rejects_invalid_uuids(bad):
    assert session.parse_id(bad) is None


def test_parse_id_accepts_uppercase_uuid():
    assert session.parse_id(SID_SHARED.upper()) == SID_SHARED
