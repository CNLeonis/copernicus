# Wykrywanie obszarów niedostatecznie wyposażonych w usługi

Aplikacja wskazuje obszary Opola o ograniczonej dostępności sklepów spożywczych, szkół lub przystanków komunikacji publicznej na podstawie zaimportowanych danych. Import podstawowy używa OpenStreetMap; punkty sklepów i szkół można uzupełnić z Overture Places, a przystanki z danych MZK Opole. Klastry K-Means/HDBSCAN grupują podobne obszary; niezależne reguły oceniają dostępność. Brak punktu w danych nie dowodzi, że usługi nie ma w rzeczywistości.

## Uruchomienie

```sh
docker compose --profile setup run --rm restore-db
docker compose up -d --build backend frontend
```

Repozytorium zawiera gotową, poprawioną bazę wraz z wynikami modeli. Pierwsze polecenie odtwarza ją po wykonaniu kopii lokalnej bazy. [Krótka instrukcja dla frontendowca](database/README.md) opisuje uruchomienie i aktualizację. Nie trzeba wykonywać importów ani treningu opisanych poniżej, aby pracować nad frontendem.

Interfejs: <http://localhost:5173>. API: <http://localhost:8000/docs>. Prototyp korzysta z rzeczywistego API i wymaga przygotowanej bazy. Kliknięcie mapy pokazuje liczniki i ocenę GIS dla punktu w promieniu 250, 500 lub 1000 m. Niebieski okrąg oznacza wybrany zasięg, a pomarańczowy obrys komórkę 250 m z przypisaniem do klastra. Zmiana promienia przelicza liczniki i ocenę punktu; klaster nadal dotyczy komórki.

## GitHub Pages

Workflow `.github/workflows/pages.yml` testuje i buduje frontend, a następnie publikuje go po pushu do `main` lub ręcznym uruchomieniu z zakładki Actions. W repozytorium wybierz **Settings → Pages → Source → GitHub Actions**. Domyślny adres tego repozytorium to <https://cnleonis.github.io/copernicus/>. Ścieżkę zasobów workflow pobiera z konfiguracji Pages.

GitHub Pages udostępnia wyłącznie frontend. FastAPI i PostgreSQL/PostGIS wymagają osobnego hostingu. Bez adresu backendu strona pokazuje mapę i komunikat o niedostępności analiz; nie podstawia wyników demonstracyjnych.

Po wdrożeniu backendu:

1. W **Settings → Secrets and variables → Actions → Variables** dodaj `VITE_API_BASE_URL` z publicznym adresem HTTPS backendu, bez końcowego `/api`, np. `https://api.example.org` (adres przykładowy).
2. W środowisku backendu ustaw `CORS_ORIGINS=["https://cnleonis.github.io"]`. Domena nie zawiera ścieżki `/copernicus/`. Przy własnej domenie zmień origin.
3. Przywróć bazę zgodnie z `database/README.md` i sprawdź `/api/health` oraz `/api/boundary` na serwerze backendu.
4. Uruchom ponownie workflow **Deploy GitHub Pages**. Zmienne `VITE_*` są odczytywane podczas budowania i są publiczne; nie umieszczaj w nich haseł ani kluczy.

Lokalna kontrola wersji Pages: `npm --prefix frontend run build -- --mode pages --base /copernicus/`, potem `npm --prefix frontend run preview -- --base /copernicus/` i <http://localhost:4173/copernicus/>. Zwykłe `npm run dev` nadal używa lokalnego proxy `/api`.

## Przygotowanie bazy od źródeł (opcjonalne)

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

Aktualny [pakiet MZK](https://www.mzkopole.pl/o-firmie/otwarte-dane/) zapisz jako `backend/data/raw/mzk_2026-11-06.zip` i po imporcie OSM uruchom:

```sh
docker compose run --rm backend python -m pipeline.import_mzk /app/data/raw/mzk_2026-11-06.zip
```

Źródłem pochodzenia danych jest Miejski Zakład Komunikacyjny sp. z o.o. w Opolu. Dane wytworzono 3.11.2026, pobrano 17.11.2026 i przetworzono: wybrano przystanki pasażerskie w buforze Opola, pominięto bliskie duplikaty. MZK nie odpowiada za wyniki tej analizy. Po każdym uzupełnieniu usług przelicz cechy, oceny i modele.

Domyślna analiza używa siatki 250 m i K-Means (`k=2`) na sześciu licznikach sklepów, szkół i przystanków w promieniach 500 i 1000 m. Liczniki przechodzą `log1p` i `StandardScaler`; dla porównawczej siatki 500 m używany jest `RobustScaler`. Dla 500 m uruchom ponownie `features --cell-size-m 500`, `assessment --size 500` i `ml --size 500`. Starszy model dziewięciu cech oraz HDBSCAN można nadal uruchomić poleceniem `python -m pipeline.ml --feature-set all_nine --algorithm all --k-values 2 3 4 5 6 7 8`. Zapisane wcześniej wyniki pozostają dostępne po identyfikatorze przebiegu. Pobieranie danych i trening działają offline; kliknięcie mapy ich nie uruchamia. Przed zastosowaniem migracji na istniejącej bazie wykonaj jej kopię.

## Interpretacja klastrów

K-Means grupuje komórki o podobnej liczbie usług. Ocena punktu w prototypie używa wybranego promienia: jest „niska”, gdy brakuje co najmniej dwóch kategorii, „średnia”, gdy brakuje jednej, i „wysoka”, gdy wszystkie trzy są dostępne; niepełne dane mogą dać „brak danych”. Oceny zapisanych komórek w tabeli poniżej używają odrębnej, progowej reguły GIS: dla każdej kategorii jest „wysoka”, gdy w promieniu 500 m jest co najmniej jeden obiekt, „średnia”, gdy obiekt jest dopiero w promieniu 1000 m, i „niska”, gdy nie ma go także w promieniu 1000 m. Łączna ocena komórki jest „niska”, jeśli co najmniej dwie z trzech kategorii mają ocenę „niska”. Są to progi przyjęte w projekcie, a nie norma planistyczna. Odległości są euklidesowe; nie uwzględniają tras pieszych ani barier.

| Siatka | Klaster | Komórki | Mediana sklepów / szkół / przystanków do 1000 m | Mediana odległości do najbliższego sklepu / szkoły / przystanku | Ocena niska / średnia / wysoka |
|---:|---|---:|---|---|---:|
| 250 m | 0 — mniej usług | 1968 | 0 / 0 / 5 | 1003 / 1418 / 625 m | 998 / 933 / 37 |
| 250 m | 1 — więcej usług | 566 | 12 / 2 / 26 | 261 / 453 / 192 m | 0 / 87 / 479 |
| 500 m | 0 — mniej usług | 546 | 0 / 0 / 5 | 999 / 1350 / 608 m | 275 / 250 / 21 |
| 500 m | 1 — więcej usług | 123 | 15 / 3 / 27 | 194 / 448 / 177 m | 0 / 16 / 107 |

W siatce 250 m wszystkie 998 komórek z niską oceną znalazło się w klastrze z mniejszą liczbą usług, ale ten klaster obejmuje też 933 komórek z oceną średnią. Klaster nie jest więc etykietą „obszar niedostatecznie wyposażony”. Tylko 230 z tych 998 komórek ma w danych przesłanki potencjalnego zamieszkania; brak takich przesłanek w pozostałych komórkach nie dowodzi, że są niezamieszkane. Bez danych o ludności nie można stwierdzić, ilu mieszkańców dotyczy ograniczona dostępność.

Sześć liczników pozwoliło przypisać wszystkie 2534 analizowane komórki siatki 250 m, podczas gdy model dziewięciu cech przypisał 2063 z nich, ponieważ brakowało części odległości do najbliższych usług. Mediany odległości w tabeli liczone są tylko dla komórek z dostępną odległością. Po usunięciu potwierdzonego duplikatu Kauflandu oraz 13 zdublowanych wpisów szkół oraz 25 zdublowanych reprezentacji przystanków i przeliczeniu wyników Silhouette wynosi 0,521 dla 250 m i 0,564 dla 500 m w przestrzeni sześciu cech; tych wartości nie porównuje się bezpośrednio z wynikiem dziewięciu cech. Wariant cech wybrano po obejrzeniu tych samych danych, dlatego wyników na odłożonych obszarach nie należy przedstawiać jako niezależnego potwierdzenia przewagi modelu.

## Testy

Backend: w `backend/` zainstaluj `requirements-dev.txt` i uruchom `python -m pytest tests/api tests/pipeline`. Testy z oznaczeniem `db` wymagają PostGIS. Frontend: `npm --prefix frontend test` oraz `npm --prefix frontend run build`.
