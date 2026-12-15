# HACS Custom Repository — instrukcja dla testerów

Użyj osobnej instancji testowej Home Assistant. Po potwierdzeniu, że beta została opublikowana, otwórz HACS → ⋮ → **Custom repositories**. Wklej **https://github.com/eugeniusz1995/ShopMate**, ustaw kategorię **Integration** i dodaj repozytorium.

W HACS otwórz ShopMate, włącz wersje wstępne, jeśli lista ich nie pokazuje, i wybierz najnowszą betę. Zrestartuj Home Assistant, przejdź do **Ustawienia → Urządzenia i usługi → Dodaj integrację → ShopMate**. Otwórz ShopMate z paska bocznego. Opcjonalna karta Lovelace ma typ `custom:shopmate-app-card`.

Przy kolejnych wydaniach użyj **Ustawienia → System → Aktualizacje → ShopMate** lub otwórz ShopMate w HACS. Po pobraniu wydania zrestartuj Home Assistant.

Użyj syntetycznych danych. Podaj wersję HA, ShopMate i kroki odtworzenia w [GitHub Issues](https://github.com/eugeniusz1995/ShopMate/issues). Usuń z logów adresy prywatne, tokeny i dane kart lojalnościowych.

Dokumentacja mechanizmu dodawania repozytorium: [HACS Custom Repositories](https://www.hacs.dev/docs/faq/custom_repositories/).
