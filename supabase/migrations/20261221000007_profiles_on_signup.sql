-- Create a profile row for every new login (name and phone from sign-up metadata)
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, private as $$
begin
  insert into public.profiles (id, full_name, phone_e164)
  values (new.id,
          coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1)),
          nullif(trim(new.raw_user_meta_data ->> 'phone'), ''))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Owners and managers can see the names of people in their own business
create policy "teammates read profiles" on profiles for select using (
  exists (
    select 1 from tenant_members mine
    join tenant_members theirs on theirs.tenant_id = mine.tenant_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = profiles.id
  )
);
