# HACS Custom Repository — instrukcja dla testerów

Użyj osobnej instancji testowej Home Assistant. Po potwierdzeniu, że beta została opublikowana, otwórz HACS → ⋮ → **Custom repositories**. Wklej **https://github.com/eugeniusz1995/ShopMate**, ustaw kategorię **Integration** i dodaj repozytorium.

W HACS otwórz ShopMate, włącz wersje wstępne, jeśli lista ich nie pokazuje, i wybierz **0.1.0-beta.1**. Zrestartuj Home Assistant, przejdź do **Ustawienia → Urządzenia i usługi → Dodaj integrację → ShopMate**. Otwórz ShopMate z paska bocznego. Opcjonalna karta Lovelace ma typ `custom:shopmate-app-card`.

Użyj syntetycznych danych. Podaj wersję HA, ShopMate i kroki odtworzenia w [GitHub Issues](https://github.com/eugeniusz1995/ShopMate/issues). Usuń z logów adresy prywatne, tokeny i dane kart lojalnościowych.

Dokumentacja mechanizmu dodawania repozytorium: [HACS Custom Repositories](https://www.hacs.dev/docs/faq/custom_repositories/).
