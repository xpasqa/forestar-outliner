package api

import (
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

// webHandler serves the built web app (homepage at /, app at /app/) from dir,
// so one container can serve everything when no CDN is in front.
//
//   - Existing files are served as they are.
//   - Unknown paths under /app/ get the app shell (client-side routes).
//   - Anything else unknown gets a 404.
//   - Hashed assets are cached for a year; HTML, the service worker and the
//     manifest are always revalidated so new releases show up.
func webHandler(dir string) http.Handler {
	root := os.DirFS(dir)
	files := http.FileServerFS(root)
	exists := func(p string) bool {
		st, err := fs.Stat(root, strings.TrimPrefix(p, "/"))
		return err == nil && !st.IsDir()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := path.Clean("/" + r.URL.Path)
		switch {
		case strings.HasPrefix(p, "/assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case strings.HasSuffix(p, ".png"), strings.HasSuffix(p, ".svg"), strings.HasSuffix(p, ".ico"), strings.HasSuffix(p, ".woff2"):
			w.Header().Set("Cache-Control", "public, max-age=86400")
		default:
			w.Header().Set("Cache-Control", "no-cache")
		}

		target := p
		if strings.HasSuffix(p, "/") {
			target = p + "index.html"
		}
		if !exists(target) {
			if p == "/app" || strings.HasPrefix(p, "/app/") {
				target = "/app/index.html"
			} else {
				http.NotFound(w, r)
				return
			}
		}
		// FileServer redirects ".../index.html" to "./"; serve the file directly instead.
		if strings.HasSuffix(target, "/index.html") {
			http.ServeFileFS(w, r, root, strings.TrimPrefix(target, "/"))
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = target
		files.ServeHTTP(w, r2)
	})
}
