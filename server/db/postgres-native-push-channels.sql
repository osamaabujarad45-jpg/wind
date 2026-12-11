-- NTF-01 (08a): which per-event notification channels a device registered. NULL is an older build that only has the
-- channel 'default'; the server names a per-event channel only for channel_set >= 1 (08b).
ALTER TABLE native_push_tokens ADD COLUMN IF NOT EXISTS channel_set INTEGER CHECK (channel_set IS NULL OR channel_set BETWEEN 1 AND 1000);
