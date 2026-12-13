# There's nothing to watch...

The silver screen's heyday is arguably behind us.

[Browse the posters](https://nothing-to-watch.port80.ch/). The most popular films sit in the center. Move toward the edges to find lesser-known titles. Select a poster to see the film’s details or save it to your favorites.

## Run locally

With [Bun](https://bun.sh/) installed, run these commands from a fresh checkout.

```sh
bun install
cp .env.local.example .env.local
bun dev
```

Open [localhost:3000](http://localhost:3000). The repo includes a sample of the film collection.

## Data and licenses

Film data comes from the [TMDB Movies Dataset on Kaggle](https://www.kaggle.com/datasets/asaniczka/tmdb-movies-dataset-2023-930k-movies/data).

The code uses the MIT license, with separate terms for shaders (CC BY-NC-SA 3.0) and film data and images (ODC-By 1.0). See [LICENSE](LICENSE).
