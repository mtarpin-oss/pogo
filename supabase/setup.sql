-- POGO Hockey League : installation de la base de données Supabase
-- À coller en entier dans Supabase > SQL Editor > New query, puis cliquer « Run ».
-- On peut le relancer : il recrée tout à partir des données du 8 décembre 2026.

drop table if exists public.teams, public.settings, public.salaries, public.admins cascade;
drop function if exists public.do_trade(text,text,text,text,bigint,text,text,bigint);
drop function if exists public.claim_team(text);
drop function if exists public.release_team(text);
drop function if exists public.is_admin();

-- Commissaires (administrateurs)
create table public.admins(user_id uuid primary key references auth.users on delete cascade);

-- Réglages de la ligue
create table public.settings(id int primary key default 1 check (id = 1), name text not null, cap bigint not null);
insert into public.settings values (1, 'POGO Hockey League', 104000000);

-- Salaires corrigés à la main par le commissaire (clé = nom normalisé|position)
create table public.salaries(k text primary key, sal bigint not null check (sal >= 0));

-- Équipes
create table public.teams(
  id text primary key,
  name text not null,
  owner text,
  ord int not null default 0,
  trades int not null default 0,
  players jsonb not null default '[]'::jsonb,
  owner_id uuid unique references auth.users on delete set null,
  owner_name text,
  updated_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists(select 1 from admins where user_id = auth.uid()) $$;

alter table public.admins enable row level security;
alter table public.settings enable row level security;
alter table public.salaries enable row level security;
alter table public.teams enable row level security;

create policy "admin: voir son statut" on public.admins for select to authenticated using (user_id = auth.uid());
create policy "settings: lecture" on public.settings for select to authenticated using (true);
create policy "settings: commissaire" on public.settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "salaries: lecture" on public.salaries for select to authenticated using (true);
create policy "salaries: commissaire" on public.salaries for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "teams: lecture" on public.teams for select to authenticated using (true);
-- Aucune écriture directe sur teams : tout passe par les fonctions ci-dessous.

-- Réclamer son équipe (une seule par compte)
create or replace function public.claim_team(p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  if exists(select 1 from teams where owner_id = auth.uid()) then raise exception 'Votre compte gère déjà une équipe.'; end if;
  select coalesce(raw_user_meta_data->>'name', email) into v_name from auth.users where id = auth.uid();
  update teams set owner_id = auth.uid(), owner_name = v_name, updated_at = now()
   where id = p_team and owner_id is null;
  if not found then raise exception 'Cette équipe est déjà associée à un compte.'; end if;
end $$;

-- Retirer le lien équipe-compte (commissaire seulement)
create or replace function public.release_team(p_team text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au commissaire.'; end if;
  update teams set owner_id = null, owner_name = null, updated_at = now() where id = p_team;
end $$;

-- Faire un échange : p_out quitte l'équipe, le nouveau joueur arrive.
create or replace function public.do_trade(p_team text, p_out text, p_name text, p_pos text, p_sal bigint, p_nhl text, p_key text, p_pid bigint default null)
returns void language plpgsql security definer set search_path = public as $$
declare t teams; o jsonb; v_cap bigint; v_pay bigint; v_day text; v_new jsonb;
begin
  select * into t from teams where id = p_team for update;
  if not found then raise exception 'Équipe introuvable.'; end if;
  if auth.uid() is null or (t.owner_id is distinct from auth.uid() and not public.is_admin()) then
    raise exception 'Vous ne pouvez modifier que votre propre équipe.'; end if;
  if t.trades >= 10 then raise exception 'Cette équipe a utilisé ses 10 échanges.'; end if;
  select e into o from jsonb_array_elements(t.players) e where e->>'id' = p_out and coalesce((e->>'res')::boolean, false) = false;
  if o is null then raise exception 'Joueur sortant introuvable ou déjà inactif.'; end if;
  if o->>'pos' <> p_pos then raise exception 'L’échange doit se faire à la même position.'; end if;
  if p_key is null or p_key = '' or p_name is null or p_name = '' then raise exception 'Joueur invalide.'; end if;
  if exists(select 1 from teams x, jsonb_array_elements(x.players) e
             where e->>'k' = p_key and coalesce((e->>'res')::boolean, false) = false) then
    raise exception '% n’est plus disponible.', p_name; end if;
  select cap into v_cap from settings where id = 1;
  select coalesce(sum((e->>'sal')::bigint), 0) into v_pay from jsonb_array_elements(t.players) e
   where coalesce((e->>'res')::boolean, false) = false;
  if v_pay - coalesce((o->>'sal')::bigint, 0) + p_sal > v_cap then raise exception 'Cet échange dépasserait le plafond salarial.'; end if;
  v_day := to_char((now() at time zone 'America/Toronto')::date, 'YYYY-MM-DD');
  v_new := jsonb_build_object('id', substr(md5(random()::text || clock_timestamp()::text), 1, 7), 'name', p_name, 'pos', p_pos,
            'sal', p_sal, 'nhl', p_nhl, 'since', v_day, 'k', p_key);
  if p_pid is not null then v_new := v_new || jsonb_build_object('pid', p_pid); end if;
  update teams set
    players = (select jsonb_agg(case when e->>'id' = p_out then e || jsonb_build_object('res', true, 'until', v_day) else e end)
               from jsonb_array_elements(t.players) e) || jsonb_build_array(v_new),
    trades = t.trades + 1, updated_at = now()
   where id = p_team;
end $$;

revoke all on function public.claim_team(text), public.release_team(text), public.do_trade(text,text,text,text,bigint,text,text,bigint), public.is_admin() from public, anon;
grant execute on function public.claim_team(text), public.release_team(text), public.do_trade(text,text,text,text,bigint,text,text,bigint), public.is_admin() to authenticated;

-- Mises à jour en direct de la page
do $$ begin
  alter publication supabase_realtime add table public.teams;
exception when others then null; end $$;

-- Données au 8 décembre 2026 (avant les matchs du soir). « base » = points officiels à cette date.
insert into public.teams(id, name, owner, ord, trades, players) values
  ('colossus','Colossus de Laval','Mathieu Arpin',0,4,'[{"id": "684023d", "name": "Leon Draisaitl", "nhl": "EDM", "pos": "F", "sal": 14000000, "base": {"b": 28, "p": 28}, "k": "leondraisaitl|F"}, {"id": "055a5c7", "name": "Matthew Boldy", "nhl": "MIN", "pos": "F", "sal": 7000000, "base": {"b": 16, "p": 21, "tc": 2}, "k": "matthewboldy|F"}, {"id": "8636960", "name": "Macklin Celebrini", "nhl": "SJS", "pos": "F", "sal": 975000, "base": {"b": 15, "p": 26}, "k": "macklincelebrini|F"}, {"id": "50ec255", "name": "Jack Hughes", "nhl": "NJD", "pos": "F", "sal": 8000000, "base": {"b": 15, "p": 29}, "k": "jackhughes|F"}, {"id": "80d9c05", "name": "Drake Batherson", "nhl": "OTT", "pos": "F", "sal": 4975000, "base": {"b": 12, "p": 11, "tc": 1}, "k": "drakebatherson|F"}, {"id": "187adb7", "name": "Jimmy Snuggerud", "nhl": "STL", "pos": "F", "sal": 950000, "base": {"b": 16, "p": 8}, "k": "jimmysnuggerud|F"}, {"id": "ee10fc5", "name": "Nick Suzuki", "nhl": "MTL", "pos": "F", "sal": 7875000, "base": {"b": 12, "p": 12}, "k": "nicksuzuki|F"}, {"id": "5088dfa", "name": "Morgan Geekie", "nhl": "BOS", "pos": "F", "sal": 5500000, "base": {"b": 9, "p": 18}, "k": "morgangeekie|F"}, {"id": "bf4ee37", "name": "Kirill Marchenko", "nhl": "TOR", "pos": "F", "sal": 3850000, "base": {"b": 6, "p": 9, "tc": 1}, "k": "kirillmarchenko|F"}, {"id": "7531370", "name": "Dylan Guenther", "nhl": "UTA", "pos": "F", "sal": 7142857, "base": {"b": 7, "p": 12}, "k": "dylanguenther|F"}, {"id": "bdab0c9", "name": "Michael Misa", "nhl": "SJS", "pos": "F", "sal": 986250, "base": {"b": 6, "p": 10}, "k": "michaelmisa|F"}, {"id": "0803b7a", "name": "Easton Cowan", "nhl": "TOR", "pos": "F", "sal": 900000, "base": {"b": 6, "p": 9}, "k": "eastoncowan|F"}, {"id": "b89df43", "name": "Anton Frondell", "nhl": "CHI", "pos": "F", "sal": 986250, "base": {"b": 6, "p": 9}, "k": "antonfrondell|F"}, {"id": "14137c5", "name": "Bryan Rust", "nhl": "PIT", "pos": "F", "res": true, "sal": 5125000, "base": {"b": 3, "p": 2}, "k": "bryanrust|F"}, {"id": "e7710e7", "name": "Logan Stankoven", "nhl": "CAR", "pos": "F", "sal": 6000000, "base": {"p": 6}, "k": "loganstankoven|F"}, {"id": "2f5251e", "name": "Matvei Gridin", "nhl": "CGY", "pos": "F", "res": true, "sal": 953750, "base": {"p": 1}, "k": "matveigridin|F"}, {"id": "2629b5a", "name": "Matthew Schaefer", "nhl": "NYI", "pos": "D", "sal": 986250, "base": {"b": 9, "p": 17, "tc": 1}, "k": "matthewschaefer|D"}, {"id": "9e844a1", "name": "Zachary Werenski", "nhl": "CBJ", "pos": "D", "sal": 9583333, "base": {"b": 7, "p": 19}, "k": "zacharywerenski|D"}, {"id": "096f6f4", "name": "Adam Fox", "nhl": "NYR", "pos": "D", "sal": 9500000, "base": {"b": 2, "p": 29}, "k": "adamfox|D"}, {"id": "6dadbc7", "name": "Cole Hutson", "nhl": "WSH", "pos": "D", "sal": 952083, "base": {"b": 11, "p": 17}, "k": "colehutson|D"}, {"id": "6d98c75", "name": "Mattias Ekholm", "nhl": "EDM", "pos": "D", "sal": 4000000, "base": {"b": 4, "p": 12}, "k": "mattiasekholm|D"}, {"id": "fae7a82", "name": "Denton Mateychuk", "nhl": "CBJ", "pos": "D", "sal": 886667, "base": {"b": 4, "p": 3}, "k": "dentonmateychuk|D"}, {"id": "643c298", "name": "Charles-Edouard D''Astous", "nhl": "TBL", "pos": "D", "sal": 875000, "base": {"b": 1, "p": 3}, "k": "charlesedouarddastous|D"}, {"id": "7f7f426", "name": "Sam Dickinson", "nhl": "SJS", "pos": "D", "res": true, "sal": 953750, "base": {"b": 1, "p": 2}, "k": "samdickinson|D"}, {"id": "29f10b6", "name": "Jacob Markstrom", "nhl": "FLA", "pos": "G", "sal": 6000000, "base": {"bl": 1, "dp": 1, "v": 10, "vp": 1}, "k": "jacobmarkstrom|G"}, {"id": "1c34e87", "name": "Jacob Fowler", "nhl": "MTL", "pos": "G", "sal": 945833, "base": {"bl": 1, "dp": 3, "v": 8}, "k": "jacobfowler|G"}, {"id": "51928e1", "name": "Scott Wedgewood", "nhl": "COL", "pos": "G", "res": true, "sal": 2500000, "base": {"df": 1, "v": 1}, "k": "scottwedgewood|G"}]'::jsonb),
  ('cardinaux','Cardinaux de Richelieu','Bruno Lauret',1,6,'[{"id": "f78a9ab", "name": "Tage Thompson", "nhl": "BUF", "pos": "F", "sal": 7142857, "base": {"b": 17, "p": 15, "tc": 1}, "k": "tagethompson|F"}, {"id": "2fc036b", "name": "Nikita Kucherov", "nhl": "TBL", "pos": "F", "sal": 9500000, "base": {"b": 10, "p": 23, "tc": 1}, "k": "nikitakucherov|F"}, {"id": "fe0e056", "name": "Nathan MacKinnon", "nhl": "COL", "pos": "F", "res": true, "sal": 12604000, "base": {"b": 10, "p": 20}, "k": "nathanmackinnon|F"}, {"id": "02898a5", "name": "Vasily Podkolzin", "nhl": "EDM", "pos": "F", "sal": 2950000, "base": {"b": 17, "p": 11}, "k": "vasilypodkolzin|F"}, {"id": "b15e7a2", "name": "Cole Caufield", "nhl": "MTL", "pos": "F", "sal": 7850000, "base": {"b": 12, "p": 9}, "k": "colecaufield|F"}, {"id": "f031b89", "name": "Ryan Leonard", "nhl": "WSH", "pos": "F", "sal": 950000, "base": {"b": 12, "p": 15}, "k": "ryanleonard|F"}, {"id": "7abfa49", "name": "Ivar Stenberg", "nhl": "SJS", "pos": "F", "sal": 1075000, "base": {"b": 10, "p": 13}, "k": "ivarstenberg|F"}, {"id": "1ccde42", "name": "Gavin McKenna", "nhl": "TOR", "pos": "F", "sal": 1075000, "base": {"b": 8, "p": 11}, "k": "gavinmckenna|F"}, {"id": "ffba59b", "name": "Brady Tkachuk", "nhl": "FLA", "pos": "F", "sal": 8205714, "base": {"b": 7, "p": 11}, "k": "bradytkachuk|F"}, {"id": "cb693bb", "name": "Fraser Minten", "nhl": "BOS", "pos": "F", "sal": 879167, "base": {"b": 10, "p": 8}, "k": "fraserminten|F"}, {"id": "8b9b28b", "name": "Ryan O''Reilly", "nhl": "NSH", "pos": "F", "sal": 4500000, "base": {"b": 5, "p": 18}, "k": "ryanoreilly|F"}, {"id": "9e8fca7", "name": "Cutter Gauthier", "nhl": "ANA", "pos": "F", "sal": 13500000, "base": {"b": 7, "p": 5, "tc": 1}, "k": "cuttergauthier|F"}, {"id": "1422da6", "name": "Porter Martone", "nhl": "PHI", "pos": "F", "sal": 977917, "base": {"b": 4, "p": 7}, "k": "portermartone|F"}, {"id": "ec75ded", "name": "Arseny Gritsyuk", "nhl": "NJD", "pos": "F", "sal": 3250000, "base": {"b": 5, "p": 13}, "k": "arsenygritsyuk|F"}, {"id": "a139e9a", "name": "John Tavares", "nhl": "TOR", "pos": "F", "res": true, "sal": 4380000, "base": {"b": 2, "p": 5}, "k": "johntavares|F"}, {"id": "a78bc38", "name": "Parker Kelly", "nhl": "COL", "pos": "F", "res": true, "sal": 1700000, "base": {"b": 2, "p": 4}, "k": "parkerkelly|F"}, {"id": "ca1bae4", "name": "Jonathan Lekkerimaki", "nhl": "VAN", "pos": "F", "sal": 918333, "base": {"b": 4, "p": 7}, "k": "jonathanlekkerimaki|F"}, {"id": "d5253be", "name": "Chris Kreider", "nhl": "MTL", "pos": "F", "res": true, "sal": 2150000, "base": {"b": 1, "p": 3}, "k": "chriskreider|F"}, {"id": "3fafe55", "name": "Wyatt Johnston", "nhl": "DAL", "pos": "F", "res": true, "sal": 8400000, "base": {"p": 4}, "k": "wyattjohnston|F"}, {"id": "6de3b72", "name": "Evan Bouchard", "nhl": "EDM", "pos": "D", "sal": 10500000, "base": {"b": 13, "p": 36, "tc": 1}, "k": "evanbouchard|D"}, {"id": "7fe526c", "name": "Quinn Hughes", "nhl": "MIN", "pos": "D", "sal": 7850000, "base": {"b": 8, "p": 28}, "k": "quinnhughes|D"}, {"id": "e11d6f9", "name": "Cale Makar", "nhl": "COL", "pos": "D", "sal": 9000000, "base": {"b": 7, "p": 23}, "k": "calemakar|D"}, {"id": "fa03c6a", "name": "Shayne Gostisbehere", "nhl": "CAR", "pos": "D", "sal": 3200000, "base": {"b": 4, "p": 19}, "k": "shaynegostisbehere|D"}, {"id": "5aaab2a", "name": "Tristan Luneau", "nhl": "ANA", "pos": "D", "sal": 865000, "base": {"b": 3, "p": 11}, "k": "tristanluneau|D"}, {"id": "39bd886", "name": "Ryker Evans", "nhl": "SEA", "pos": "D", "res": true, "sal": 2050000, "base": {"b": 3, "p": 4}, "k": "rykerevans|D"}, {"id": "e611dfa", "name": "Brent Burns", "nhl": "COL", "pos": "D", "sal": 850000, "base": {"b": 1, "p": 9}, "k": "brentburns|D"}, {"id": "fc9cbae", "name": "Zeev Buium", "nhl": "VAN", "pos": "D", "sal": 966500, "base": {"b": 3, "p": 2}, "k": "zeevbuium|D"}, {"id": "0894440", "name": "Artyom Levshunov", "nhl": "CHI", "pos": "D", "res": true, "sal": 975000, "base": {"b": 1, "p": 2}, "k": "artyomlevshunov|D"}, {"id": "24b585a", "name": "Logan Thompson", "nhl": "WSH", "pos": "G", "sal": 5850000, "base": {"bl": 1, "p": 1, "v": 10, "vp": 1}, "k": "loganthompson|G"}, {"id": "283b78f", "name": "Brandon Bussi", "nhl": "CAR", "pos": "G", "sal": 1900000, "base": {"bl": 1, "df": 1, "dp": 1, "v": 7, "vp": 1}, "k": "brandonbussi|G"}]'::jsonb),
  ('quatar','Quatar Black & Gold HC','Alexandre Areosa',2,6,'[{"id": "df35fdb", "name": "Connor McDavid", "nhl": "EDM", "pos": "F", "sal": 12500000, "base": {"b": 18, "p": 51}, "k": "connormcdavid|F"}, {"id": "4fc0a43", "name": "Beckett Sennecke", "nhl": "ANA", "pos": "F", "sal": 953750, "base": {"b": 15, "p": 18}, "k": "beckettsennecke|F"}, {"id": "d1079e1", "name": "Martin Necas", "nhl": "COL", "pos": "F", "sal": 11500000, "base": {"b": 11, "p": 19}, "k": "martinnecas|F"}, {"id": "9745097", "name": "Jack Quinn", "nhl": "BUF", "pos": "F", "sal": 3375000, "base": {"b": 16, "p": 14}, "k": "jackquinn|F"}, {"id": "a38e6b5", "name": "Andrei Svechnikov", "nhl": "CAR", "pos": "F", "sal": 7750000, "base": {"b": 13, "p": 11}, "k": "andreisvechnikov|F"}, {"id": "2026d99", "name": "Matvei Michkov", "nhl": "PHI", "pos": "F", "sal": 950000, "base": {"b": 13, "p": 10}, "k": "matveimichkov|F"}, {"id": "2b5fd2e", "name": "Will Smith", "nhl": "SJS", "pos": "F", "sal": 950000, "base": {"b": 10, "p": 12}, "k": "willsmith|F"}, {"id": "8cffa11", "name": "Luke Evangelista", "nhl": "NJD", "pos": "F", "sal": 3000000, "base": {"b": 8, "p": 15}, "k": "lukeevangelista|F"}, {"id": "a09b0c6", "name": "Aliaksei Protas", "nhl": "WSH", "pos": "F", "sal": 3375000, "base": {"b": 3, "p": 12}, "k": "aliakseiprotas|F"}, {"id": "1c35d25", "name": "Emmitt Finnie", "nhl": "DET", "pos": "F", "sal": 921667, "base": {"b": 6, "p": 2}, "k": "emmittfinnie|F"}, {"id": "27a1195", "name": "Mark Jankowski", "nhl": "CAR", "pos": "F", "sal": 1850000, "base": {"b": 5, "p": 2}, "k": "markjankowski|F"}, {"id": "dba8bc6", "name": "Alexander Ovechkin", "nhl": "WSH", "pos": "F", "sal": 4250000, "base": {"b": 2, "p": 7}, "k": "alexanderovechkin|F"}, {"id": "d57facb", "name": "Alexandre Texier", "nhl": "MTL", "pos": "F", "sal": 2500000, "base": {"b": 2, "p": 5}, "k": "alexandretexier|F"}, {"id": "e4f47d1", "name": "Taylor Hall", "nhl": "CAR", "pos": "F", "res": true, "sal": 3166667, "base": {"b": 3, "p": 2}, "k": "taylorhall|F"}, {"id": "1197855", "name": "Ivan Demidov", "nhl": "MTL", "pos": "F", "sal": 940833, "base": {"b": 1, "p": 1}, "k": "ivandemidov|F"}, {"id": "6546605", "name": "Mats Zuccarello", "nhl": "LAK", "pos": "F", "res": true, "sal": 1000000, "base": {"p": 1}, "k": "matszuccarello|F"}, {"id": "2839056", "name": "Lane Hutson", "nhl": "MTL", "pos": "D", "sal": 8850000, "base": {"b": 5, "p": 21}, "k": "lanehutson|D"}, {"id": "d8cf078", "name": "Miro Heiskanen", "nhl": "DAL", "pos": "D", "sal": 8450000, "base": {"b": 7, "p": 13}, "k": "miroheiskanen|D"}, {"id": "b8e6ce1", "name": "Rasmus Dahlin", "nhl": "BUF", "pos": "D", "sal": 11000000, "base": {"b": 7, "p": 14}, "k": "rasmusdahlin|D"}, {"id": "9d15f69", "name": "Jakob Chychrun", "nhl": "WSH", "pos": "D", "sal": 9000000, "base": {"b": 3, "p": 13}, "k": "jakobchychrun|D"}, {"id": "57b540e", "name": "Devon Toews", "nhl": "COL", "pos": "D", "sal": 7250000, "base": {"b": 6, "p": 7}, "k": "devontoews|D"}, {"id": "174c07d", "name": "Zayne Parekh", "nhl": "CGY", "pos": "D", "sal": 953750, "base": {"b": 2, "p": 9}, "k": "zayneparekh|D"}, {"id": "41af64b", "name": "Mikhail Sergachev", "nhl": "UTA", "pos": "D", "sal": 8500000, "base": {"b": 3, "p": 7}, "k": "mikhailsergachev|D"}, {"id": "6e1f467", "name": "Zeev Buium", "nhl": "VAN", "pos": "D", "res": true, "sal": 966500, "base": {"p": 4}, "k": "zeevbuium|D"}, {"id": "0d2482d", "name": "Mattias Samuelsson", "nhl": "BUF", "pos": "D", "res": true, "sal": 4285714, "base": {"p": 1}, "k": "mattiassamuelsson|D"}, {"id": "ab2870f", "name": "Jake McCabe", "nhl": "TOR", "pos": "D", "res": true, "sal": 4491898, "base": {}, "k": "jakemccabe|D"}, {"id": "921a12d", "name": "Jesper Wallstedt", "nhl": "MIN", "pos": "G", "sal": 2200000, "base": {"b": 1, "df": 2, "dp": 3, "v": 16, "vp": 2}, "k": "jesperwallstedt|G"}, {"id": "7a001bf", "name": "Pyotr Kochetkov", "nhl": "CAR", "pos": "G", "sal": 2000000, "base": {"bl": 1, "dp": 1, "v": 6}, "k": "pyotrkochetkov|G"}, {"id": "f7fc3da", "name": "Jakub Dobes", "nhl": "MTL", "pos": "G", "res": true, "sal": 965000, "base": {"dp": 2, "v": 1}, "k": "jakubdobes|G"}]'::jsonb);

-- APRÈS avoir créé votre compte sur le site, remplacez l'adresse ci-dessous par la vôtre
-- et exécutez seulement cette ligne pour devenir commissaire :
-- insert into public.admins select id from auth.users where email = 'votre.adresse@exemple.com';
