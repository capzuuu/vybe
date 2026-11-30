-- ══════════════════════════════════════════════════════════════════════════════
-- Vybe: Persistent Global Chat Messages Schema
-- Applied to Supabase Postgres (public.global_chat_messages)
-- ══════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.global_chat_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_msg_id TEXT NOT NULL UNIQUE CHECK (char_length(client_msg_id) BETWEEN 4 AND 80),
  session_id TEXT NOT NULL CHECK (char_length(session_id) BETWEEN 1 AND 80),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  sender TEXT NOT NULL CHECK (char_length(btrim(sender)) BETWEEN 1 AND 32),
  avatar SMALLINT NOT NULL DEFAULT 0 CHECK (avatar >= 0 AND avatar <= 20),
  is_authenticated BOOLEAN NOT NULL DEFAULT FALSE,
  text TEXT NOT NULL DEFAULT '' CHECK (char_length(text) <= 360),
  recommendation JSONB,
  reply_to JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT global_chat_messages_non_empty CHECK (
    char_length(btrim(text)) > 0 OR recommendation IS NOT NULL
  ),
  CONSTRAINT global_chat_messages_rec_object CHECK (
    recommendation IS NULL
    OR (
      jsonb_typeof(recommendation) = 'object'
      AND octet_length(recommendation::text) <= 1500
    )
  ),
  CONSTRAINT global_chat_messages_reply_object CHECK (
    reply_to IS NULL
    OR (
      jsonb_typeof(reply_to) = 'object'
      AND octet_length(reply_to::text) <= 600
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_global_chat_messages_created_at
  ON public.global_chat_messages (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_global_chat_messages_user_id
  ON public.global_chat_messages (user_id)
  WHERE user_id IS NOT NULL;

GRANT SELECT, INSERT ON public.global_chat_messages TO anon, authenticated;
GRANT DELETE ON public.global_chat_messages TO authenticated;

ALTER TABLE public.global_chat_messages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'global_chat_messages'
      AND policyname = 'Global chat messages are readable by everyone'
  ) THEN
    CREATE POLICY "Global chat messages are readable by everyone"
      ON public.global_chat_messages
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'global_chat_messages'
      AND policyname = 'Authenticated users can post global chat messages'
  ) THEN
    CREATE POLICY "Authenticated users can post global chat messages"
      ON public.global_chat_messages
      FOR INSERT
      TO authenticated
      WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND is_authenticated = true
        AND char_length(btrim(sender)) BETWEEN 1 AND 32
        AND (char_length(btrim(text)) > 0 OR recommendation IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'global_chat_messages'
      AND policyname = 'Guests can post global chat messages'
  ) THEN
    CREATE POLICY "Guests can post global chat messages"
      ON public.global_chat_messages
      FOR INSERT
      TO anon
      WITH CHECK (
        user_id IS NULL
        AND is_authenticated = false
        AND char_length(btrim(sender)) BETWEEN 1 AND 32
        AND (char_length(btrim(text)) > 0 OR recommendation IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'global_chat_messages'
      AND policyname = 'Users can delete their own global chat messages'
  ) THEN
    CREATE POLICY "Users can delete their own global chat messages"
      ON public.global_chat_messages
      FOR DELETE
      TO authenticated
      USING ((SELECT auth.uid()) = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'global_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.global_chat_messages;
  END IF;
END $$;
