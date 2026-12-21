-- PMK ITERA Presenter gets a second role (D-16), owner request 2026-12-21 (presenter plan K9).
--   operator   Operator Presenter   the PMK ITERA team: shared worship orders, songs and the projector
--   pengguna   Pengguna Presenter   anyone at ITERA: a personal space, may create and join teams
-- No initial rule: once the presenter accepts the role, a super admin adds
-- "pengguna -> email domain itera.ac.id" (D-19) on the Integrations page.

insert into public.app_roles (app_key, key, name, description, sort_order) values
  ('presenter', 'pengguna', 'Pengguna Presenter', 'Warga ITERA (email itera.ac.id): ruang pribadi, boleh membuat tim dan diundang ke tim. Tidak masuk tim PMK ITERA.', 20);
