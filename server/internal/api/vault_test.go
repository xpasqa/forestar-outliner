package api

import (
	"net/http"
	"testing"
)

func TestVaultPin(t *testing.T) {
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")

	var st vaultState
	if code := c.do("GET", "/api/v1/vault", nil, &st); code != 200 || st.Configured {
		t.Fatalf("fresh vault: %d %+v", code, st)
	}
	if code := c.do("POST", "/api/v1/vault/unlock", map[string]string{"pin": "123456"}, nil); code != http.StatusConflict {
		t.Fatalf("unlock before setup: %d", code)
	}
	if code := c.do("PUT", "/api/v1/vault/pin", map[string]string{"pin": "12ab56"}, nil); code != http.StatusBadRequest {
		t.Fatalf("non-digit PIN accepted: %d", code)
	}
	if code := c.do("PUT", "/api/v1/vault/pin", map[string]string{"pin": "123456"}, nil); code != http.StatusNoContent {
		t.Fatalf("set PIN: %d", code)
	}
	if code := c.do("POST", "/api/v1/vault/unlock", map[string]string{"pin": "123456"}, nil); code != http.StatusNoContent {
		t.Fatalf("right PIN: %d", code)
	}
	// Changing it needs the current PIN.
	if code := c.do("PUT", "/api/v1/vault/pin", map[string]string{"pin": "654321"}, nil); code != http.StatusForbidden {
		t.Fatalf("change without current PIN: %d", code)
	}
	if code := c.do("PUT", "/api/v1/vault/pin", map[string]string{"pin": "654321", "current": "123456"}, nil); code != http.StatusNoContent {
		t.Fatalf("change with current PIN: %d", code)
	}

	// Ten wrong PINs lock it, even for the right one.
	for i := 0; i < vaultFreeTries-1; i++ {
		if code := c.do("POST", "/api/v1/vault/unlock", map[string]string{"pin": "000000"}, nil); code != http.StatusForbidden {
			t.Fatalf("wrong PIN %d: %d", i, code)
		}
	}
	if code := c.do("POST", "/api/v1/vault/unlock", map[string]string{"pin": "000000"}, nil); code != http.StatusTooManyRequests {
		t.Fatalf("10th wrong PIN should lock: %d", code)
	}
	if code := c.do("POST", "/api/v1/vault/unlock", map[string]string{"pin": "654321"}, nil); code != http.StatusTooManyRequests {
		t.Fatalf("locked vault opened: %d", code)
	}
	if code := c.do("GET", "/api/v1/vault", nil, &st); code != 200 || st.RetryIn <= 0 {
		t.Fatalf("lock not reported: %+v", st)
	}

	// Forgotten: the account password resets it and lifts the lock.
	if code := c.do("PUT", "/api/v1/vault/pin", map[string]string{"pin": "111111", "password": "wrong-password"}, nil); code != http.StatusForbidden {
		t.Fatalf("reset with wrong password: %d", code)
	}
	if code := c.do("PUT", "/api/v1/vault/pin", map[string]string{"pin": "111111", "password": testPassword}, nil); code != http.StatusNoContent {
		t.Fatalf("reset with password: %d", code)
	}
	if code := c.do("POST", "/api/v1/vault/unlock", map[string]string{"pin": "111111"}, nil); code != http.StatusNoContent {
		t.Fatalf("new PIN after reset: %d", code)
	}

	// Another user's vault is separate.
	d, _ := login(t, e, "ben@example.com")
	if code := d.do("GET", "/api/v1/vault", nil, &st); code != 200 || st.Configured {
		t.Fatalf("vault leaked across users: %+v", st)
	}
}
