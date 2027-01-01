-- Appointments Review 4 R13 (approved by Rasel for dev, Dec 20): the firm can block a client from
-- moving an appointment to another time on the same day. Off by default, so nothing changes for
-- existing firms. Another day stays allowed and cancelling is never blocked; staff are not limited.
ALTER TABLE appointment_settings
  ADD COLUMN block_same_day_reschedule BOOLEAN NOT NULL DEFAULT false;
