-- MemoryMap AI — Supabase PostgreSQL Schema & Row-Level Security Policies
-- Run this migration in your Supabase SQL Editor when connecting a Supabase project.

create extension if not exists "uuid-ossp";

-- 1. User Profiles
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  email text,
  full_name text,
  avatar_url text,
  bio text,
  home_city text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 2. User Preferences
create table if not exists public.user_preferences (
  user_id uuid references public.profiles(id) on delete cascade primary key,
  theme text default 'dark' check (theme in ('dark', 'light')),
  voice_enabled boolean default true,
  voice_rate numeric default 1.0,
  auto_speak_responses boolean default false,
  default_memory_privacy text default 'private' check (default_memory_privacy in ('private', 'shared')),
  map_style text default 'midnight' check (map_style in ('midnight', 'satellite', 'light')),
  updated_at timestamptz default now()
);

-- 3. Saved Locations
create table if not exists public.saved_locations (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  name text not null,
  country text,
  region text,
  category text default 'landmark',
  lat double precision not null,
  lng double precision not null,
  description text,
  source_url text,
  is_custom_marker boolean default false,
  created_at timestamptz default now()
);

-- 4. Memories
create table if not exists public.memories (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  title text not null,
  story text not null,
  memory_date date not null,
  location_name text not null,
  country text,
  lat double precision not null,
  lng double precision not null,
  tags text[] default '{}',
  people text[] default '{}',
  event_name text,
  privacy text default 'private' check (privacy in ('private', 'shared')),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 5. Memory Attachments (Photos, Videos, Voice Notes)
create table if not exists public.memory_attachments (
  id uuid default uuid_generate_v4() primary key,
  memory_id uuid references public.memories(id) on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  kind text not null check (kind in ('photo', 'video', 'audio')),
  storage_path text not null,
  caption text,
  created_at timestamptz default now()
);

-- 6. AI Conversation History
create table if not exists public.ai_conversations (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  location_name text,
  lat double precision,
  lng double precision,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  sources jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

-- 7. Saved Journeys
create table if not exists public.saved_journeys (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references public.profiles(id) on delete cascade not null,
  title text not null,
  origin_name text not null,
  destination_name text not null,
  start_date date,
  duration_days integer default 1,
  interests text[] default '{}',
  travel_pace text default 'balanced',
  notes text,
  created_at timestamptz default now()
);

-- 8. Journey Stops
create table if not exists public.journey_stops (
  id uuid default uuid_generate_v4() primary key,
  journey_id uuid references public.saved_journeys(id) on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  day_number integer not null,
  stop_order integer not null,
  name text not null,
  lat double precision not null,
  lng double precision not null,
  description text,
  estimated_duration text,
  travel_note text
);

-- Enable Row Level Security (RLS) on all tables
alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.saved_locations enable row level security;
alter table public.memories enable row level security;
alter table public.memory_attachments enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.saved_journeys enable row level security;
alter table public.journey_stops enable row level security;

-- RLS Policies: Strictly enforce user ownership
create policy "Users manage own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "Users manage own preferences" on public.user_preferences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own saved locations" on public.saved_locations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users read own or shared memories" on public.memories
  for select using (auth.uid() = user_id or privacy = 'shared');

create policy "Users insert own memories" on public.memories
  for insert with check (auth.uid() = user_id);

create policy "Users update own memories" on public.memories
  for update using (auth.uid() = user_id);

create policy "Users delete own memories" on public.memories
  for delete using (auth.uid() = user_id);

create policy "Users manage own attachments" on public.memory_attachments
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own AI conversations" on public.ai_conversations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own journeys" on public.saved_journeys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own journey stops" on public.journey_stops
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Private storage bucket for memory attachments
insert into storage.buckets (id, name, public)
values ('memory-attachments', 'memory-attachments', false)
on conflict (id) do nothing;
