import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import app
from app.routers.chat import chat_manager


class GlobalChatWebSocketTests(unittest.TestCase):
    def setUp(self):
        chat_manager.connections.clear()
        chat_manager.history.clear()
        self.client = TestClient(app)

    def test_broadcast_history_topics_and_recommendation_sanitization(self):
        with self.client.websocket_connect("/api/v1/chat/ws?session_id=user-a") as ws_a:
            init_a = ws_a.receive_json()
            self.assertEqual(init_a["type"], "history")
            self.assertEqual(init_a["online_count"], 1)

            with self.client.websocket_connect("/api/v1/chat/ws?session_id=user-b") as ws_b:
                init_b = ws_b.receive_json()
                self.assertEqual(init_b["type"], "history")
                self.assertEqual(init_b["online_count"], 2)

                presence_a = ws_a.receive_json()
                self.assertEqual(presence_a["type"], "presence")
                self.assertEqual(presence_a["online_count"], 2)

                ws_a.send_json(
                    {
                        "type": "message",
                        "sender": "Alice",
                        "avatar": 2,
                        "is_authenticated": True,
                        "text": "Any scary horror movie recommendations tonight?",
                        "recommendation": {
                            "id": "m-666",
                            "name": "The Conjuring",
                            "type": "movie",
                            "year": 2013,
                            "rating": 7.5,
                            "poster": "javascript:alert(1)",
                            "reason": "Chat Buzz • Horror",
                        },
                    }
                )

                msg_a = ws_a.receive_json()
                msg_b = ws_b.receive_json()
                self.assertEqual(msg_a["type"], "message")
                self.assertEqual(msg_b["type"], "message")
                self.assertEqual(msg_b["message"]["sender"], "Alice")
                self.assertEqual(msg_b["message"]["recommendation"]["name"], "The Conjuring")
                # Unsafe javascript: poster URL must be stripped
                self.assertIsNone(msg_b["message"]["recommendation"]["poster"])
                self.assertIn("Horror", msg_b["trending_topics"])

                # Valid HTTPS poster URL is preserved
                ws_b.send_json(
                    {
                        "type": "message",
                        "sender": "Bob",
                        "text": "Try this kdrama!",
                        "recommendation": {
                            "id": "tv-101",
                            "name": "Crash Landing on You",
                            "type": "series",
                            "year": 2019,
                            "rating": 8.7,
                            "poster": "https://image.tmdb.org/t/p/w500/sample.jpg",
                        },
                    }
                )
                msg_a2 = ws_a.receive_json()
                self.assertEqual(
                    msg_a2["message"]["recommendation"]["poster"],
                    "https://image.tmdb.org/t/p/w500/sample.jpg",
                )
                self.assertIn("K-Drama", msg_a2["trending_topics"])

        hist_res = self.client.get("/api/v1/chat/history")
        self.assertEqual(hist_res.status_code, 200)
        body = hist_res.json()
        self.assertEqual(len(body["messages"]), 2)
        self.assertIn("Horror", body["trending_topics"])

    def test_rate_limiting_and_ping_pong(self):
        with self.client.websocket_connect("/api/v1/chat/ws?session_id=spammer") as ws:
            ws.receive_json()  # history
            ws.send_json({"type": "ping"})
            self.assertEqual(ws.receive_json()["type"], "pong")

            for i in range(6):
                ws.send_json({"type": "message", "sender": "Spam", "text": f"msg {i}"})
                ev = ws.receive_json()
                self.assertEqual(ev["type"], "message")

            ws.send_json({"type": "message", "sender": "Spam", "text": "msg 7"})
            err = ws.receive_json()
            self.assertEqual(err["type"], "error")

    def test_rejects_untrusted_origin(self):
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect(
                "/api/v1/chat/ws",
                headers={"Origin": "https://evil-phishing.example.com"},
            ) as ws:
                ws.receive_json()

    def test_reply_to_and_deduplicated_presence_sessions(self):
        with self.client.websocket_connect("/api/v1/chat/ws?session_id=same-user") as ws1:
            init1 = ws1.receive_json()
            self.assertEqual(init1["online_count"], 1)
            self.assertEqual(init1["online_sessions"], ["same-user"])

            # Second tab from same session_id should deduplicate to 1 online user
            with self.client.websocket_connect("/api/v1/chat/ws?session_id=same-user") as ws2:
                init2 = ws2.receive_json()
                self.assertEqual(init2["online_count"], 1)
                self.assertEqual(init2["online_sessions"], ["same-user"])
                ws1.receive_json()  # presence update

                ws1.send_json(
                    {
                        "type": "message",
                        "id": "msg-reply-1",
                        "sender": "Alice",
                        "text": "I agree!",
                        "reply_to": {
                            "id": "msg-original-1",
                            "sender": "Bob",
                            "text": "Inception is amazing",
                        },
                    }
                )
                msg = ws2.receive_json()
                self.assertEqual(msg["message"]["id"], "msg-reply-1")
                self.assertEqual(msg["message"]["reply_to"]["id"], "msg-original-1")
                self.assertEqual(msg["message"]["reply_to"]["sender"], "Bob")

    def test_user_id_and_reply_ownership_metadata_sanitization(self):
        alice_uuid = "11111111-2222-3333-4444-555555555555"
        bob_uuid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"

        with self.client.websocket_connect("/api/v1/chat/ws?session_id=tab-1") as ws_a:
            ws_a.receive_json()  # history
            with self.client.websocket_connect("/api/v1/chat/ws?session_id=tab-2") as ws_b:
                ws_b.receive_json()  # history
                ws_a.receive_json()  # presence

                # Authenticated message preserves valid user_id and reply_to identity metadata
                ws_a.send_json(
                    {
                        "type": "message",
                        "id": "msg-auth-1",
                        "sender": "Alice",
                        "is_authenticated": True,
                        "user_id": alice_uuid,
                        "text": "Replying to Bob",
                        "reply_to": {
                            "id": "msg-bob-1",
                            "sender": "Bob",
                            "text": "Hello everyone",
                            "user_id": bob_uuid,
                            "session_id": "tab-2",
                        },
                    }
                )
                msg_a = ws_a.receive_json()
                msg_b = ws_b.receive_json()
                self.assertEqual(msg_a["message"]["user_id"], alice_uuid)
                self.assertEqual(msg_b["message"]["user_id"], alice_uuid)
                self.assertEqual(msg_b["message"]["reply_to"]["user_id"], bob_uuid)
                self.assertEqual(msg_b["message"]["reply_to"]["session_id"], "tab-2")

                # Unauthenticated message must not carry a spoofed user_id
                ws_b.send_json(
                    {
                        "type": "message",
                        "id": "msg-guest-1",
                        "sender": "Guest",
                        "is_authenticated": False,
                        "user_id": alice_uuid,
                        "text": "Guest message",
                        "reply_to": {
                            "id": "msg-auth-1",
                            "sender": "Alice",
                            "text": "Replying to Bob",
                            "user_id": "invalid user id with spaces!",
                            "session_id": "tab-1",
                        },
                    }
                )
                guest_msg = ws_a.receive_json()["message"]
                self.assertIsNone(guest_msg["user_id"])
                self.assertNotIn("user_id", guest_msg["reply_to"])
                self.assertEqual(guest_msg["reply_to"]["session_id"], "tab-1")


if __name__ == "__main__":
    unittest.main()
