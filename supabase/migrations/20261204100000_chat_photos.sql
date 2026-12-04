-- Photos sent to the trip Assistant, kept as they were picked, so a chat
-- reopened later can still show them at full size (the chat row itself keeps
-- only a small thumbnail: lib/chatPhotos.js, components/askThread.js).
--
-- Private, like the chats: a photo lives at <user id>/<trip id>/<random name>,
-- and only that person can put one there, read it or take it away — and only
-- while they are on the trip, the same rule trip_chats has. Read through a
-- signed link, made when the viewer opens.
--
-- Deleting a chat removes its photos (the page does it); deleting the account
-- clears the person's folder (app/api/account/route.js).
--
-- Safe to run twice.

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('chat-photos', 'chat-photos', false, 26214400,
  array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists chat_photos_read on storage.objects;
create policy chat_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_trip_member(((storage.foldername(name))[2])::uuid));

drop policy if exists chat_photos_add on storage.objects;
create policy chat_photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_trip_member(((storage.foldername(name))[2])::uuid));

drop policy if exists chat_photos_remove on storage.objects;
create policy chat_photos_remove on storage.objects for delete to authenticated
  using (bucket_id = 'chat-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_trip_member(((storage.foldername(name))[2])::uuid));
