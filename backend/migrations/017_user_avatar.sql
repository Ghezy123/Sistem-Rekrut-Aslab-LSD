-- ============================================================================
-- Migration 017: Optional User Profile Photo (Private Supabase Storage Bucket)
-- - Adds public.users.avatar_path (strict UUID path CHECK, no SVG / traversal)
-- - Creates private bucket 'avatars' (max 2 MB, image/jpeg, image/png, image/webp)
-- - Access is mediated exclusively by Edge Function 'api' (batch 1-hour Signed URLs)
-- ============================================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS avatar_path text NULL;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_avatar_path_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_avatar_path_check
  CHECK (
    avatar_path IS NULL
    OR avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png)$'
  );

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  false,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 2097152,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];
