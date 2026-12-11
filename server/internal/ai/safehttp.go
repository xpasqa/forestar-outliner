package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"
)

// DefaultModel is only a starting point; users pick their own provider URL.
const DefaultModel = "gpt-4o-mini"

// ValidateBaseURL checks a user-supplied provider URL. Only https is allowed
// unless allowInsecure (tests, local development against a local model).
func ValidateBaseURL(raw string, allowInsecure bool) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("enter your provider's API URL, like https://api.example.com/v1")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", errors.New("enter a full URL, like https://api.example.com/v1")
	}
	if u.Scheme != "https" && !(allowInsecure && u.Scheme == "http") {
		return "", errors.New("the URL must start with https://")
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("the URL must not contain a login, query or #fragment")
	}
	if len(raw) > 300 {
		return "", errors.New("the URL is too long")
	}
	return strings.TrimRight(u.String(), "/"), nil
}

// SafeHTTPClient refuses to connect to private, loopback and link-local
// addresses. Users choose the provider URL, so without this anyone could make
// the server call internal services (the database, cloud metadata, …).
// The check runs on the resolved IP at connect time, which also covers
// redirects and DNS rebinding.
func SafeHTTPClient(allowPrivate bool) *http.Client {
	dialer := &net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			if allowPrivate {
				return nil
			}
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			ip, err := netip.ParseAddr(host)
			if err != nil {
				return err
			}
			if !publicIP(ip.Unmap()) {
				return fmt.Errorf("refusing to connect to non-public address %s", ip)
			}
			return nil
		},
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.DialContext = dialer.DialContext
	tr.Proxy = nil // a proxy would bypass the address check
	return &http.Client{
		Transport: tr,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			return nil
		},
	}
}

var cgnat = netip.MustParsePrefix("100.64.0.0/10")

func publicIP(ip netip.Addr) bool {
	return ip.IsGlobalUnicast() && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !cgnat.Contains(ip)
}

// Ping checks that the key, URL and model work with a tiny request.
func (c *Client) Ping(ctx context.Context) error {
	if !c.Configured() {
		return ErrNotConfigured
	}
	var out struct{}
	_, err := c.Complete(ctx, "Reply with the JSON object {\"ok\": true}.", "ping", 10, &out)
	return err
}

// ProviderMessage pulls a readable message out of a provider error body.
func ProviderMessage(err error) string {
	var up *UpstreamError
	if !errors.As(err, &up) {
		return ""
	}
	var body struct {
		Error any `json:"error"`
	}
	msg := up.Body
	if json.Unmarshal([]byte(up.Body), &body) == nil {
		switch e := body.Error.(type) {
		case string:
			msg = e
		case map[string]any:
			if m, ok := e["message"].(string); ok {
				msg = m
			}
		}
	}
	return truncate(strings.TrimSpace(msg), 200)
}
