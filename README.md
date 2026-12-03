# Wykrywanie obszarów niedostatecznie wyposażonych w usługi

**Copernicus — analiza dostępności usług w Opolu**

Sprawozdanie z wykonania aplikacji internetowej

Politechnika Opolska · Wydział Informatyki · Analiza danych przestrzennych

**[Otwórz aplikację](https://cnleonis.github.io/copernicus/)** · [Prezentacja](presentation/slides) · [Uruchomienie lokalne](#10-uruchomienie-i-publikacja) · [Wyniki analizy](#7-wyniki-i-interpretacja)

## Streszczenie

W ramach projektu wykonano aplikację internetową do analizy przestrzennej dostępności sklepów spożywczych, szkół i przystanków komunikacji publicznej w Opolu. Połączono dane OpenStreetMap, Overture Places i MZK Opole, obliczenia GIS w bazie PostGIS oraz grupowanie komórek siatki algorytmem K-Means. Interfejs umożliwia wskazanie punktu na mapie, wybór promienia analizy i odczyt liczby usług, odległości do najbliższych obiektów oraz oceny dostępności.

Domyślny model wykorzystuje sześć liczników usług dla promieni 500 i 1000 m. Obejmuje 2534 komórki siatki 250 m i dzieli je na dwie grupy o odmiennym profilu wyposażenia w usługi. Wybór dwóch klastrów uzasadniają wyniki trzech metryk wewnętrznych w porównaniu wariantów `k=2…8`. Oceny „niska”, „średnia” i „wysoka” wynikają z osobnych, jawnych reguł GIS. Klaster opisuje podobieństwo cech i nie stanowi oceny jakości życia.

Opracowanie opisuje istniejącą implementację oraz zapisane wyniki. Liczby odnoszą się do konkretnej kopii danych, a nie do stanu usług aktualizowanego na żywo. Metadane eksperymentu pochodzą z 30 listopada 2026 r.; podczas redakcji sprawozdania nie trenowano ponownie modeli.

## 1. Cel i zakres projektu

Celem projektu było przygotowanie narzędzia pozwalającego wskazać części Opola, w których dostępność podstawowych usług może być ograniczona, oraz porównać obszary o podobnym profilu usług. Pytanie badawcze brzmi:

> Czy na podstawie danych przestrzennych, miar dostępności i grupowania bez nadzoru można wyróżnić charakterystyczne grupy obszarów Opola oraz wskazać wśród nich miejsca o ograniczonym dostępie do usług?

Analiza obejmuje sklepy spożywcze, szkoły i przystanki. Użytkownik może sprawdzić punkt w granicach miasta w promieniu 250, 500 lub 1000 m, odczytać wynik i porównać go z warstwą klastrów. Zasięgi te są parametrami projektu. Nie należy traktować ich jako obowiązującej normy urbanistycznej ani przeliczać bezpośrednio na czas dojścia pieszo.

Projekt nie bada jakości usług, opinii mieszkańców, częstotliwości kursowania transportu ani liczby osób dotkniętych ograniczoną dostępnością. Wynik służy eksploracji danych i nie jest samodzielną rekomendacją lokalizacji inwestycji.

## 2. Architektura i technologie

Aplikację podzielono na interfejs, serwer API i bazę przestrzenną. Import danych, generowanie siatek, obliczanie cech i trening modeli wykonuje się poza obsługą użytkownika. API oblicza miary dla wskazanego punktu oraz odczytuje wcześniej zapisane wyniki dotyczące jego komórki.

| Warstwa | Technologie | Rola |
|---|---|---|
| Interfejs | React, JavaScript/JSX, Vite, Leaflet | Mapa, wybór lokalizacji, panel wyników i warstwy |
| API | Python, FastAPI, Pydantic | Walidacja żądań i udostępnianie analiz |
| Dostęp do bazy | SQLAlchemy, psycopg | Połączenia i zapytania SQL |
| Baza przestrzenna | PostgreSQL 17, PostGIS 3.5 | Geometrie, obliczenia przestrzenne i zapis wyników |
| GIS i modelowanie | Shapely, pyproj, NumPy, scikit-learn | Siatki, cechy, transformacje i K-Means |
| Uruchomienie i publikacja | Docker Compose, GitHub Actions | Środowisko lokalne oraz budowanie i publikacja frontendu |

Przepływ danych ma następującą postać:

```text
OpenStreetMap + Overture Places + MZK Opole
                    ↓
         Import i kontrola jakości
                    ↓
          PostgreSQL / PostGIS
                    ↓
          Siatka i cechy GIS
                    ↓
      Reguły dostępności + K-Means
                    ↓
             Zapis wyników
                    ↓
        FastAPI → React / Leaflet
```

Kod interfejsu znajduje się w `frontend/src`, API w `backend/app`, a etapy przygotowania danych w `backend/pipeline`. Schemat bazy opisują migracje w `backend/db/migrations`. Katalog `database` zawiera współdzielony zrzut oraz procedurę jego odtwarzania.

## 3. Dane i baza przestrzenna

### 3.1. Źródła i zakres zbioru

Podstawowym źródłem jest OpenStreetMap, z którego pobrano granicę administracyjną, usługi i warstwy kontekstowe. Overture Places uzupełnia sklepy i szkoły, natomiast dane MZK Opole uzupełniają przystanki. Import uwzględnia miasto i bufor 2 km, aby usługi położone tuż poza granicą nie były pomijane przy ocenie lokalizacji przygranicznych.

| Kategoria | W granicach Opola | Poza granicą, w buforze | Razem |
|---|---:|---:|---:|
| Sklepy spożywcze | 258 | 34 | 292 |
| Szkoły | 55 | 12 | 67 |
| Przystanki | 554 | 99 | 653 |
| **Łącznie** | **867** | **145** | **1012** |

Liczebności pochodzą z [metadanych eksperymentu](assets/readme/experiment_metadata.json) i odpowiadają zestawowi opisanemu w [instrukcji bazy](database/README.md). Dane MZK wytworzono 3 listopada 2026 r., pobrano 17 listopada 2026 r. i przetworzono przez wybór oraz deduplikację przystanków. MZK nie odpowiada za wyniki analizy.

### 3.2. Kontrola jakości

Importery filtrują kategorie, sprawdzają geometrię i ograniczają wielokrotne liczenie tych samych usług. Dla Overture wymagane są odpowiednia kategoria, nazwa, status obiektu i dostateczna wiarygodność. Porównanie nazw, kategorii i położenia służy wykrywaniu duplikatów między źródłami; przypadki niejednoznaczne wymagają ostrożności.

Udokumentowane korekty obejmowały usunięcie jednego duplikatu sklepu, 13 zdublowanych wpisów szkół i 25 reprezentacji przystanków. Wyniki prezentowane dalej odnoszą się do zbioru po korektach i przeliczeniu analiz. Brak obiektu w bazie nie dowodzi, że nie istnieje on w terenie. Bieżący uproszczony schemat nie zachowuje pełnego pochodzenia każdego punktu, dlatego nie przypisuje się poszczególnym źródłom udziałów przez zgadywanie.

### 3.3. Układy współrzędnych i zapis danych

Przeglądarka i GeoJSON korzystają z WGS84 (`EPSG:4326`). Odległości i powierzchnie obliczane są w metrycznym układzie `EPSG:2180`. Wartości w metrach nie są wyznaczane bezpośrednio z długości i szerokości geograficznej.

| Tabele | Zawartość |
|---|---|
| `city_boundary` | Granica administracyjna Opola |
| `services`, `land_cover` | Usługi i warstwy kontekstowe |
| `analysis_cells`, `cell_features` | Siatki i cechy dostępności |
| `ml_runs`, `cluster_assignments` | Parametry przebiegów i przypisania do klastrów |
| `cluster_statistics`, `accessibility_results` | Charakterystyki grup i oceny GIS |

## 4. Metoda GIS i przygotowanie cech

### 4.1. Jednostki analizy

Podstawową jednostką jest komórka regularnej siatki 250 × 250 m. Przygotowano również wariant 500 × 500 m. Siatki wyrównano do wspólnego początku; komórki graniczne mają geometrię przyciętą do miasta i zachowaną geometrię pełnego kwadratu. Drobne fragmenty obejmujące mniej niż 10% powierzchni kwadratu są oznaczane jako `excluded_sliver` i wyłączane z podstawowej próby modelowej.

Cechy oblicza się względem punktu reprezentatywnego komórki. Preferowany jest centroid, jeżeli spełnia warunki położenia; w przeciwnym razie dobierany jest punkt wewnętrzny odpowiedniego fragmentu. Obecność obszaru mieszkaniowego lub budynku stanowi przesłankę potencjalnego zamieszkania. Nie jest to pomiar liczby mieszkańców.

### 4.2. Sześć liczników wejściowych

| Kategoria | Licznik w promieniu 500 m | Licznik w promieniu 1000 m |
|---|---|---|
| Sklepy | `shops_500m` | `shops_1000m` |
| Szkoły | `schools_500m` | `schools_1000m` |
| Przystanki | `bus_stops_500m` | `bus_stops_1000m` |

Trzy kategorie i dwa zasięgi dają sześć cech domyślnego modelu. Licznik do 1000 m obejmuje również obiekty znajdujące się do 500 m. Osobno obliczane są trzy odległości do najbliższego obiektu każdej kategorii. Są one dostępne w analizie GIS i wariancie dziewięciu cech, ale nie są wejściem domyślnego K-Means.

**250 m oznacza rozmiar komórki podstawowej siatki, a 500 i 1000 m — promienie liczenia usług.** Dodatkowy promień 250 m w interfejsie dotyczy analizy klikniętego punktu i nie dodaje kolumn do modelu.

Wartości brakujące nie są zastępowane zerem. Zero jest prawidłowym wynikiem zliczania przy wystarczającym pokryciu danych; `null` oznacza brak wiarygodnej wartości. Dla najbliższych usług kontrolowany jest także zasięg zbioru źródłowego.

## 5. Jawne reguły oceny dostępności

### 5.1. Ocena komórki siatki

Dla każdej kategorii usług stosuje się następujące kryteria:

| Ocena kategorii | Kryterium |
|---|---|
| Wysoka | Co najmniej jeden obiekt w promieniu 500 m |
| Średnia | Brak obiektu do 500 m, ale co najmniej jeden do 1000 m |
| Niska | Brak obiektu również w promieniu 1000 m |
| Brak danych | Nie można wiarygodnie wyznaczyć wymaganych liczników |

Ocena łączna komórki jest niska przy co najmniej dwóch niskich ocenach kategorii. Przy kompletnych danych jest średnia, jeśli jedna kategoria ma ocenę niską lub co najmniej dwie mają ocenę średnią; w pozostałych przypadkach jest wysoka. Dwie znane niskie oceny wystarczają do rozstrzygnięcia wyniku nawet przy braku danych trzeciej kategorii. W innych nierozstrzygalnych przypadkach wynik to „brak danych”. Implementację opisuje [moduł ocen GIS](backend/pipeline/assessment.py).

### 5.2. Ocena klikniętego punktu

Interfejs ocenia dokładnie wskazany punkt przy jednym wybranym promieniu: 250, 500 lub 1000 m. Wynik jest wysoki, jeśli znaleziono wszystkie trzy kategorie, średni przy braku jednej i niski przy braku co najmniej dwóch. Nieznane wartości są obsługiwane osobno; dwa znane braki kategorii wystarczają do wyniku niskiego.

Ocena punktu może zmienić się po zmianie promienia. Przypisanie jego komórki do klastra pozostaje wynikiem wcześniej wykonanej analizy sześciu cech. Reguły GIS są przyjętą interpretacją dostępności i nie stanowią etykiet treningowych K-Means.

## 6. Model K-Means i wybór liczby klastrów

### 6.1. Przygotowanie i uczenie

K-Means jest metodą uczenia nienadzorowanego. Grupuje obserwacje według podobieństwa cech, dążąc do ograniczenia zróżnicowania wewnątrz grup. W projekcie obserwacją jest komórka siatki, opisana sześcioma licznikami usług. Model nie otrzymuje ocen „niska”, „średnia” ani „wysoka”.

Przed grupowaniem stosowana jest transformacja `log1p`, ograniczająca wpływ bardzo dużych zliczeń, a następnie skalowanie. Dla siatki 250 m wykorzystano `StandardScaler`; dla wariantu 500 m — `RobustScaler`. Do uczenia trafiają dopuszczone komórki z kompletnymi, skończonymi wartościami wymaganych cech.

| Parametr wariantu podstawowego | Wartość |
|---|---|
| Siatka i liczba obserwacji | 250 m; 2534 komórki |
| Wejście | Sześć liczników usług |
| Przetwarzanie | `log1p` → `StandardScaler` |
| Liczba klastrów | `k=2`, wybrane z zakresu `2…8` |
| Inicjalizacja | `k-means++`, `n_init=20` |
| Maksymalna liczba iteracji | `max_iter=300` |
| Ziarno wariantu prezentowanego | `random_state=42` |

Parametry, metryki i przypisania zapisywane są w bazie. Kliknięcie mapy nie uruchamia importu ani treningu. Bieżący pipeline rozwija K-Means; HDBSCAN pozostaje eksperymentem archiwalnym.

### 6.2. Dlaczego sześć cech?

Wariant sześciu liczników umożliwił przypisanie wszystkich 2534 analizowanych komórek podstawowej siatki. Wariant dziewięciu cech, rozszerzony o trzy odległości do najbliższych usług, objął 2063 komórki z powodu braków części odległości.

W zapisanych przebiegach dla `k=2` Silhouette wynosi około 0,521 dla sześciu cech i 0,399 dla dziewięciu. Wynik ten wspierał wybór wariantu o czytelnej interpretacji i pełnym pokryciu próby, lecz **nie dowodzi samodzielnie przewagi sześciu cech**: porównywane przestrzenie cech i liczby obserwacji są różne. Wariant wybrano po obejrzeniu tych samych danych, co ogranicza niezależność późniejszej oceny.

### 6.3. Metryki i porównanie k=2…8

Nie ma znanych, poprawnych etykiet klastrów, dlatego accuracy, precision i recall nie służą tutaj do oceny grupowania. Wykorzystano trzy metryki wewnętrzne, badające zwartość i rozdzielenie grup:

| Metryka | Co pomaga ocenić | Korzystny kierunek |
|---|---|---|
| Silhouette | Dopasowanie obserwacji do własnej grupy względem innych grup | Wyższy wynik |
| Davies–Bouldin | Rozrzut grup względem odległości między ich środkami | Niższy wynik |
| Calinski–Harabasz | Zróżnicowanie między grupami względem zróżnicowania wewnątrz grup | Wyższy wynik |

Poniższe wyniki dotyczą tej samej siatki 250 m, tych samych 2534 komórek, sześciu cech i ziarna 42. Wartości zaokrąglono; pełne liczby znajdują się w [zapisie przebiegów](assets/readme/kmeans_runs.csv).

| k | Silhouette ↑ | Davies–Bouldin ↓ | Calinski–Harabasz ↑ | Najmniejszy klaster |
|---:|---:|---:|---:|---:|
| **2** | **0,521** | **0,900** | **2457** | **566** |
| 3 | 0,415 | 0,937 | 2429 | 264 |
| 4 | 0,389 | 1,083 | 2277 | 165 |
| 5 | 0,390 | 1,066 | 2109 | 164 |
| 6 | 0,403 | 1,148 | 2014 | 156 |
| 7 | 0,424 | 1,085 | 1937 | 156 |
| 8 | 0,424 | 1,025 | 1910 | 104 |

Dla `k=2` uzyskano najwyższy Silhouette i Calinski–Harabasz oraz najniższy Davies–Bouldin spośród sprawdzonych wariantów. Dwie grupy przyjęto więc jako domyślny podział w aplikacji. Nie oznacza to, że miasto ma obiektywnie tylko dwa typy obszarów; większe `k` pozwala oglądać bardziej szczegółowe podziały.

W eksperymentach zapisano również inercję i przebiegi dla ziaren 42–46. Inercja jest miarą dopasowania, lecz zwykle maleje wraz ze wzrostem `k`, dlatego sama nie rozstrzyga wyboru liczby grup. ARI służy w procedurze eksperymentalnej do porównywania stabilności przypisań. Metryki grupowania nie potwierdzają społecznej użyteczności wyników ani trafności progów GIS.

## 7. Wyniki i interpretacja

### 7.1. Charakterystyka grup

| Siatka | Klaster | Liczba komórek | Mediany liczby sklepów / szkół / przystanków do 1000 m | Ocena GIS: niska / średnia / wysoka |
|---|---|---:|---|---|
| 250 m | 0 — mniej usług | 1968 | 0 / 0 / 5 | 998 / 933 / 37 |
| 250 m | 1 — więcej usług | 566 | 12 / 2 / 26 | 0 / 87 / 479 |
| 500 m | 0 — mniej usług | 546 | 0 / 0 / 5 | 275 / 250 / 21 |
| 500 m | 1 — więcej usług | 123 | 15 / 3 / 27 | 0 / 16 / 107 |

Nazwy „mniej usług” i „więcej usług” wynikają z profili grup. Numery klastrów są identyfikatorami, a nie rangami jakości. W wariancie 500 m model obejmuje 669 komórek i uzyskuje Silhouette około 0,564. Ze względu na inną siatkę, próbę i skaler nie należy traktować tej wartości jako bezpośredniego dowodu przewagi nad siatką 250 m.

![Profile dwóch klastrów: mediany liczników usług i rozkład ocen GIS](assets/readme/profiles.png)

*Rysunek 1. Profile klastrów podstawowego modelu: mediany liczby usług do 1000 m oraz liczebności ocen GIS.*

Odległości do najbliższych usług pozostają pomocniczym opisem klastrów:

| Siatka | Klaster | Mediana odległości do sklepu | Do szkoły | Do przystanku |
|---|---:|---:|---:|---:|
| 250 m | 0 | 1003 m | 1418 m | 625 m |
| 250 m | 1 | 261 m | 453 m | 192 m |
| 500 m | 0 | 999 m | 1350 m | 608 m |
| 500 m | 1 | 194 m | 448 m | 177 m |

Mediany odległości obliczono wyłącznie dla komórek z dostępną wartością danej odległości. Nie są to dodatkowe wejścia modelu sześciu liczników.

### 7.2. Porównanie klastrów z oceną GIS

![Mapa klastrów K-Means i odrębna mapa oceny dostępności GIS w Opolu](assets/readme/maps.png)

*Rysunek 2. Po lewej podobieństwo komórek według K-Means; po prawej ocena dostępności według progów GIS. Siatka 250 m.*

Wszystkie 998 komórek z niską oceną GIS znajduje się w klastrze o mniejszej liczbie usług. Jednocześnie ta grupa obejmuje 933 komórki z oceną średnią i 37 z wysoką. Klaster nie jest więc bezpośrednią etykietą niskiej dostępności. Obie metody korzystają z tych samych liczników, dlatego ich zgodność nie stanowi niezależnej walidacji zewnętrznej.

Wśród 998 komórek z niską oceną 230 ma przesłanki potencjalnego zamieszkania. Brak takich przesłanek w pozostałych komórkach nie dowodzi, że są niezamieszkane. Bez danych ludnościowych nie można określić liczby mieszkańców, których dotyczy ograniczona dostępność.

## 8. Interfejs i przebieg analizy punktu

Interfejs Atlas łączy mapę Leaflet z panelem wyboru promienia i wyników. Udostępnia warstwy usług i klastrów, jasny oraz ciemny motyw i układ dostosowujący się do rozmiaru ekranu. Po przybliżeniu przedstawia również bardziej szczegółowe geometrie usług.

![Interfejs Atlas w jasnym motywie z mapą usług i warstwą klastrów](assets/readme/interfejs_jasny_motyw.png)

*Rysunek 3. Przykładowy widok aplikacji z wybraną lokalizacją. Zrzut dokumentuje zapisany stan interfejsu.*

| Etap | Operacja |
|---:|---|
| 1 | Użytkownik wskazuje punkt i wybiera promień |
| 2 | Frontend wysyła `POST /api/analyze-location` |
| 3 | Backend waliduje współrzędne i położenie w granicach Opola |
| 4 | Wyznaczane są liczniki, najbliższe usługi i ocena punktu |
| 5 | Dołączane są zapisane cechy oraz przypisanie komórki do klastra |
| 6 | Panel i mapa pokazują wynik, zasięg analizy i obrys komórki |

Niebieski okrąg oznacza wybrany promień analizy, a pomarańczowy obrys wskazuje komórkę siatki. Po zmianie promienia aktualizowane są miary punktu; model komórki nie jest ponownie uczony. Nieaktualne żądania są anulowane, aby wcześniejsza odpowiedź nie nadpisała nowego wyboru. Błędy API są prezentowane użytkownikowi bez podstawiania fikcyjnych wyników.

Warstwa klastrów jest pobierana na żądanie i dotyczy opublikowanego wariantu 250 m, sześciu liczników i `k=2`. API udostępnia także granicę, usługi, komórki oraz parametry i statystyki zapisanych przebiegów. Szczegóły endpointów można przeglądać po lokalnym uruchomieniu pod adresem <http://localhost:8000/docs>.

## 9. Weryfikacja i ograniczenia

Przedstawione liczebności i metryki można sprawdzić w [metadanych eksperymentu](assets/readme/experiment_metadata.json), [tabeli przebiegów](assets/readme/kmeans_runs.csv) oraz współdzielonej bazie. Metadane wskazują zestaw cech, parametry, ziarna i sumy kontrolne danych. Sposób wykonania eksperymentów opisuje [skrypt raportujący](backend/pipeline/report_experiments.py).

Repozytorium zawiera testy API, reguł GIS, siatek, cech, importerów, modelu i interfejsu. Polecenia ich uruchomienia podano w części technicznej. Testy logiki obliczeń należy odróżniać od integracji z PostGIS i sprawdzenia pełnego wdrożenia; zaliczenie jednej grupy nie potwierdza automatycznie pozostałych.

Najważniejsze ograniczenia analizy to:

- **Kompletność danych.** Braki i nieaktualne obiekty w źródłach wpływają na liczniki oraz odległości.
- **Odległość w linii prostej.** Analiza nie uwzględnia przebiegu tras pieszych, mostów, torów i innych barier.
- **Założenia GIS.** Promienie i reguły ocen przyjęto na potrzeby projektu; zmiana progów może zmienić wynik.
- **Jednostka przestrzenna.** Punkt reprezentatywny nie opisuje każdego miejsca w komórce. Wynik zależy od rozmiaru siatki.
- **Dobór modelu.** Cechy i skalowanie wybrano po analizie danych; wyniki na odłożonych obszarach nie dowodzą niezależnie przewagi wybranego wariantu.
- **Zakres wniosków.** Obecność szkoły nie mierzy jakości edukacji, a obecność przystanku nie mierzy jakości komunikacji. Brakuje danych pozwalających wnioskować o liczbie mieszkańców i jakości życia.

## 10. Uruchomienie i publikacja

### 10.1. Praca lokalna

Wymagany jest Docker z Compose. W katalogu głównym repozytorium należy wykonać:

```sh
docker compose --profile setup run --rm restore-db
docker compose up -d --build backend frontend
```

Repozytorium zawiera gotową bazę z rzeczywistymi danymi i wynikami modeli. `restore-db` zastępuje lokalne dane przygotowaną kopią, wcześniej zapisując kopię dotychczasowej bazy w `database/backups/`. Szczegóły znajdują się w [instrukcji odtwarzania](database/README.md). Import i trening nie są wymagane do pracy z gotowym zestawem.

Interfejs jest dostępny pod adresem <http://localhost:5173>, a dokumentacja API pod <http://localhost:8000/docs>. Samo pobranie zmian repozytorium nie aktualizuje istniejącego wolumenu bazy; odtworzenie należy powtórzyć po zmianie współdzielonego zrzutu, jeżeli celem jest użycie nowego zestawu.

### 10.2. Wersja internetowa

Adres aplikacji: **[cnleonis.github.io/copernicus](https://cnleonis.github.io/copernicus/)**.

GitHub Pages udostępnia statyczny frontend. Serwer FastAPI i baza PostGIS muszą działać osobno, a adres API przekazywany jest przez `VITE_API_BASE_URL`. Workflow [publikacji](.github/workflows/pages.yml) uruchamia testy frontendu, buduje stronę i publikuje wynik. Działanie analizy wymaga dostępności serwera oraz przygotowanej bazy; sam build frontendu nie sprawdza całego wdrożenia.

### 10.3. Testy

Backend — w katalogu `backend`:

```sh
python -m pip install -r requirements-dev.txt
python -m pytest tests/api tests/pipeline
```

Testy oznaczone `db` wymagają dostępnego PostGIS i konfiguracji środowiska testowego. Frontend — z katalogu głównego, po instalacji zależności:

```sh
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
```

## 11. Wnioski

Wykonano aplikację łączącą rzeczywiste dane o usługach, obliczenia GIS i zapisane wyniki K-Means. Model wyróżnia dwa czytelne profile komórek: z mniejszą i większą liczbą usług. Dla przyjętej siatki 250 m i sześciu liczników wariant `k=2` uzyskał najkorzystniejsze wartości trzech metryk wewnętrznych w sprawdzonym zakresie `2…8`.

Reguły GIS umożliwiają wskazanie ograniczonej dostępności według jawnych kryteriów, a K-Means pokazuje szersze podobieństwo obszarów. Porównanie tych wyników ujawnia, że pojedynczy klaster może obejmować kilka ocen dostępności. Wartością projektu jest możliwość prześledzenia tej różnicy na mapie i samodzielnego sprawdzenia wybranej lokalizacji.

Wnioski odnoszą się do zgromadzonego zbioru, przyjętej siatki i odległości euklidesowych. Ewentualne rozszerzenia o sieć pieszą, dane ludnościowe lub częstotliwość transportu wymagałyby osobnego przygotowania danych i weryfikacji.

## Źródła i materiały projektu

| Zakres | Źródło |
|---|---|
| Dane podstawowe i warunki wykorzystania | [OpenStreetMap](https://www.openstreetmap.org/copyright) |
| Dane uzupełniające sklepów i szkół | [Overture Maps — atrybucja](https://docs.overturemaps.org/attribution/) |
| Dane przystanków i pochodzenie | [MZK Opole — otwarte dane](https://www.mzkopole.pl/o-firmie/otwarte-dane/) |
| Import i uzgadnianie usług | [backend/pipeline/service_import.py](backend/pipeline/service_import.py) |
| Siatka i cechy | [grid.py](backend/pipeline/grid.py), [features.py](backend/pipeline/features.py) |
| Reguły ocen i K-Means | [assessment.py](backend/pipeline/assessment.py), [ml.py](backend/pipeline/ml.py) |
| Eksperymenty i zapis wyników | [report_experiments.py](backend/pipeline/report_experiments.py), [metadane](assets/readme/experiment_metadata.json), [przebiegi CSV](assets/readme/kmeans_runs.csv) |
| API i mapa | [read.py](backend/app/api/read.py), [LocationMap.jsx](frontend/src/components/LocationMap.jsx) |
| Schemat i uruchomienie | [migracja 002](backend/db/migrations/002_single_dataset.sql), [Compose](compose.yaml), [instrukcja bazy](database/README.md) |

## Aneks. Przygotowanie danych od źródeł

Poniższa procedura służy ponownemu przygotowaniu zbioru. Import z aktualnych źródeł może dać inne liczby niż zapisane wyniki sprawozdania.

<details>
<summary>Import, obliczenia GIS i trening</summary>

```sh
docker compose up -d db
docker compose run --rm backend python -m pipeline.migrate
docker compose run --rm backend python -m pipeline.import_osm
docker compose run --rm backend python -m pipeline.grid
docker compose run --rm backend python -m pipeline.features
docker compose run --rm backend python -m pipeline.assessment
docker compose run --rm backend python -m pipeline.ml
```

Krok Overture jest opcjonalny. Po [zainstalowaniu klienta Overture](https://docs.overturemaps.org/getting-data/overturemaps-py/) pobierz plik GeoJSON dla Opola i bufora 2 km. Poniższy prostokąt wyznaczono z lokalnej granicy Opola; rzeczywiste punkty importer przycina do bufora. Po imporcie OSM, a przed obliczeniem cech, uruchom:

```sh
overturemaps download --bbox=17.75157,50.56964,18.06097,50.78796 -f geojson -t place -o backend/data/raw/opole-places.geojson
docker compose run --rm backend python -m pipeline.import_overture /app/data/raw/opole-places.geojson
```

Importer Overture przyjmuje tylko odpowiednie, otwarte punkty z nazwą i dostateczną oceną wiarygodności; odrzuca bliskie duplikaty i niejednoznaczne dopasowania. Dane RSPO nie są jeszcze importowane.

[Pakiet MZK](https://www.mzkopole.pl/o-firmie/otwarte-dane/) wykorzystany w projekcie zapisano jako `backend/data/raw/mzk_2026-11-06.zip`. Po pozyskaniu tego pliku i imporcie OSM uruchom:

```sh
docker compose run --rm backend python -m pipeline.import_mzk /app/data/raw/mzk_2026-11-06.zip
```

Źródłem pochodzenia danych jest Miejski Zakład Komunikacyjny sp. z o.o. w Opolu. Dane wytworzono 3.11.2026, pobrano 17.11.2026 i przetworzono: wybrano przystanki pasażerskie w buforze Opola, pominięto bliskie duplikaty. MZK nie odpowiada za wyniki tej analizy. Po każdym uzupełnieniu usług przelicz cechy, oceny i modele.

Domyślna analiza używa siatki 250 m i K-Means (`k=2`) na sześciu licznikach sklepów, szkół i przystanków w promieniach 500 i 1000 m. Liczniki przechodzą `log1p` i `StandardScaler`; dla porównawczej siatki 500 m używany jest `RobustScaler`. Dla 500 m uruchom ponownie `features --cell-size-m 500`, `assessment --size 500` i `ml --size 500`. Porównanie K-Means na dziewięciu cechach jest dostępne przez `python -m pipeline.ml --feature-set all_nine --k-values 2 3 4 5 6 7 8`. Pobieranie danych i trening działają offline; kliknięcie mapy ich nie uruchamia. Przed zastosowaniem migracji na istniejącej bazie wykonaj jej kopię.

HDBSCAN jest eksperymentem archiwalnym, poza bieżącym pipeline i domyślną analizą. Jego zapisane wyniki pozostają dostępne przez `/api/ml/runs?algorithm=hdbscan` i identyfikator przebiegu, wraz z oznaczeniem szumu. Kod treningu zachowuje historia Git (commit `eba33c1`), a dawny skrypt porównawczy znajduje się w `backend/archive/review_data.py`. Projekt rozwijamy zgodnie z YAGNI i KIS: tylko potrzebne funkcje i proste rozwiązania.

</details>
