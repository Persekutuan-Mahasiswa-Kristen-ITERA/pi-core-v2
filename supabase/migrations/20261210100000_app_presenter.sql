-- PMK ITERA Presenter reads its operators from PI-CORE (D-16) and signs in through PI-CORE (D-17),
-- owner request 2026-12-10. One role: Operator (build worship orders and run the projector).
-- No initial rules: a super admin gives the role on the Integrations page.

insert into public.apps (key, name, description, url, sort_order) values
  ('presenter', 'PMK ITERA Presenter', 'Presentasi ibadah (presenter.pmkitera.web.id): urutan ibadah, lagu, ayat dan layar proyektor.', 'https://presenter.pmkitera.web.id', 50);

insert into public.app_roles (app_key, key, name, description, sort_order) values
  ('presenter', 'operator', 'Operator Presenter', 'Menyusun urutan ibadah, mengelola lagu, gambar dan PDF, lalu mengendalikan tayangan.', 10);
