# Prepora: Pause

Since 6 Dec 2026 GitHub Pages serves this branch instead of `main`: a page saying Prepora is paused, and a service
worker that removes Prepora's offline copy from installed apps. The app's code on `main` is unchanged, and so is the
data on the sync server.

To bring Prepora back, point GitHub Pages at `main` again:

    gh api -X PUT repos/fouadboudouhi/prepora/pages --input - <<< '{"source":{"branch":"main","path":"/"}}'
