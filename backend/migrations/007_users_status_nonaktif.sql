-- ============================================================================
-- Migration 007: Expand public.users status CHECK to allow 'Nonaktif'
-- ============================================================================
-- Isolated from 006 because replacing an existing CHECK requires DROP CONSTRAINT.
-- ============================================================================

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE public.users
  ADD CONSTRAINT users_status_check
  CHECK (status IN ('Aktif', 'Pending', 'Nonaktif'));
