# SpotCover

Outil CLI pour récupérer toutes les covers d’albums d’une playlist Spotify et dédupliquer par URL.

## Prérequis

- Node.js 18+ (fetch natif)
- Soit un token OAuth Spotify valide, soit un Client ID/Client Secret

## Récupérer le Client ID et Client Secret

1. Va sur https://developer.spotify.com/dashboard et connecte-toi.
2. Clique sur **Create App**.
3. Renseigne un nom d’app et valide.
4. Dans l’écran de l’app, copie **Client ID** et **Client Secret**.
5. Dans **Edit Settings**, ajoute une Redirect URI (ex. `http://127.0.0.1:8888/callback`) et sauvegarde.

## Installation

```bash
npm install
npm run build
```

## Usage

```bash
node dist/index.js <playlist-url> --token <spotify-token>
node dist/index.js <playlist-url> --client-id <id> --client-secret <secret>
node dist/index.js auth --client-id <id> --client-secret <secret> [--scope <scopes>]
```

Exemples :

```bash
node dist/index.js https://open.spotify.com/playlist/22oxfznaSFfHDJ9fwVDV6U --token YOUR_TOKEN
node dist/index.js https://open.spotify.com/playlist/abc123 --client-id YOUR_ID --client-secret YOUR_SECRET
node dist/index.js auth --client-id YOUR_ID --client-secret YOUR_SECRET
node dist/index.js auth --client-id YOUR_ID --client-secret YOUR_SECRET --scope "playlist-read-public"
```

Note : si tu fournis `--client-id/--client-secret` sans `--token`, l’outil lance automatiquement le flow d’auth utilisateur puis enchaîne sur le téléchargement.

Les images sont téléchargées dans le dossier `cover/` et chaque ligne affiche le chemin du fichier téléchargé.

## Générer un token utilisateur (Authorization Code)

```bash
node dist/index.js auth --client-id YOUR_ID --client-secret YOUR_SECRET
```

Par défaut, aucun scope n’est demandé (OK pour les playlists publiques).  
Si tu veux un scope explicite :

```bash
node dist/index.js auth --client-id YOUR_ID --client-secret YOUR_SECRET --scope "playlist-read-public"
```

Puis ouvre l’URL affichée dans le terminal (`/login`). Après validation, le token sera affiché dans le terminal.
