package items_test

import (
	"bytes"
	"database/sql/driver"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/standards-lab/go-web-sdk"
	"github.com/standards-lab/go-web-sdk/upload"
	"github.com/standards-lab/sqlate/sqltest"

	"github.com/JaimeStill/capstone-mikoshi/domain/contexts"
	"github.com/JaimeStill/capstone-mikoshi/domain/items"
)

const recordLimit = 64

func routes(t *testing.T, responses ...sqltest.Response) (http.Handler, fixture) {
	t.Helper()
	f := service(t, responses...)
	r := web.NewRouter()
	r.Mount(web.NewModule(items.Routes(f.service, web.Limits{DefaultSize: 10, MaxSize: 100}, web.NewTransfer(recordLimit, 1<<20, time.Second), web.NewTransfer(math.MaxInt64, 1<<20, time.Second), slog.New(slog.DiscardHandler))))
	return r, f
}

func referenceRoutes(t *testing.T, responses ...sqltest.Response) (http.Handler, fixture) {
	t.Helper()
	f := service(t, responses...)
	r := web.NewRouter()
	r.Mount(web.NewModule(items.ReferenceRoutes(f.service, web.Limits{DefaultSize: 10, MaxSize: 100}, slog.New(slog.DiscardHandler))))
	return r, f
}

func serve(h http.Handler, method, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func post(t *testing.T, h http.Handler, disposition string, body []byte) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(http.MethodPost, "/items", bytes.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if disposition != "" {
		r.Header.Set("Content-Disposition", disposition)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

func TestRoutes_PostRecordCreatesARecordItem(t *testing.T) {
	h, f := routes(t, none(), none(), affected(1), affected(1), recordRow(record), eventWritten())
	res := post(t, h, `attachment; filename="notes.json"`, record)
	if res.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body %s)", res.Code, res.Body)
	}
	if loc := res.Header().Get("Location"); loc != "/items/"+itemID {
		t.Errorf("Location = %q, want /items/%s", loc, itemID)
	}
	var item items.Item
	if err := json.Unmarshal(res.Body.Bytes(), &item); err != nil {
		t.Fatal(err)
	}
	if item.ID != itemID || item.Type != items.TypeRecord {
		t.Errorf("item = %+v, want the created record", item)
	}
	if !bytes.Equal(stored(t, f, record), record) {
		t.Error("the stored object is not the posted bytes")
	}
	if insert := callsTo(f.rec, "INSERT INTO item"); len(insert) != 1 || insert[0].Args[2] != "notes.json" {
		t.Errorf("item insert = %+v, want the Content-Disposition file name", insert)
	}
}

func TestRoutes_PostRecordReadsAnEncodedFileName(t *testing.T) {
	h, f := routes(t, none(), none(), affected(1), affected(1), recordRow(record), eventWritten())
	if res := post(t, h, `attachment; filename*=UTF-8''%E7%A5%9E%E8%BC%BF.json`, record); res.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body %s)", res.Code, res.Body)
	}
	if insert := callsTo(f.rec, "INSERT INTO item"); len(insert) != 1 || insert[0].Args[2] != "神輿.json" {
		t.Errorf("item insert = %+v, want the decoded file name", insert)
	}
}

func TestRoutes_PostRecordRefusals(t *testing.T) {
	cases := []struct {
		name        string
		disposition string
		body        []byte
		status      int
	}{
		{"no Content-Disposition", "", record, http.StatusBadRequest},
		{"no file name", "attachment", record, http.StatusBadRequest},
		{"an empty file name", `attachment; filename=""`, record, http.StatusBadRequest},
		{"a malformed Content-Disposition", `attachment; filename="notes.json`, record, http.StatusBadRequest},
		{"a body that is not JSON", `attachment; filename="notes.json"`, []byte(`{"title": `), http.StatusBadRequest},
		{"an empty body", `attachment; filename="notes.json"`, nil, http.StatusBadRequest},
		{"a body over the limit", `attachment; filename="notes.json"`, bytes.Repeat([]byte(" "), recordLimit+1), http.StatusRequestEntityTooLarge},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, f := routes(t)
			res := post(t, h, c.disposition, c.body)
			if res.Code != c.status || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Errorf("status = %d (%s), want a %d problem", res.Code, res.Header().Get("Content-Type"), c.status)
			}
			sameOps(t, f.rec)
			if f.fake.Puts() != 0 {
				t.Errorf("puts = %d, want none", f.fake.Puts())
			}
		})
	}
}

func TestReferenceRoutes_PlaceAndWithdrawAnswerNoContent(t *testing.T) {
	path := "/contexts/" + contextID + "/items/" + itemID
	cases := []struct {
		name      string
		method    string
		responses []sqltest.Response
	}{
		{"a placing", http.MethodPut, []sqltest.Response{contextRow(contexts.KindExplicit), affected(1), eventWritten()}},
		{"a repeated placing", http.MethodPut, []sqltest.Response{contextRow(contexts.KindExplicit), violation("pk_context_item")}},
		{"a withdrawing", http.MethodDelete, []sqltest.Response{contextRow(contexts.KindExplicit), affected(1), eventWritten()}},
		{"a withdrawing of an absent reference", http.MethodDelete, []sqltest.Response{contextRow(contexts.KindExplicit), affected(0), itemRow(pdf, "document", "pdf")}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := referenceRoutes(t, c.responses...)
			if res := serve(h, c.method, path); res.Code != http.StatusNoContent || res.Body.Len() != 0 {
				t.Errorf("status = %d (body %s), want 204 with no body", res.Code, res.Body)
			}
		})
	}
}

func TestReferenceRoutes_ReadAnswersWhetherTheItemIsPlaced(t *testing.T) {
	path := "/contexts/" + contextID + "/items/" + itemID
	h, _ := referenceRoutes(t, sqltest.Response{Columns: []string{"item_id"}, Rows: [][]driver.Value{{itemID}}})
	if res := serve(h, http.MethodGet, path); res.Code != http.StatusNoContent || res.Body.Len() != 0 {
		t.Errorf("status = %d (body %s), want 204 with no body", res.Code, res.Body)
	}
	h, _ = referenceRoutes(t, none())
	res := serve(h, http.MethodGet, path)
	var p web.Problem
	if err := json.Unmarshal(res.Body.Bytes(), &p); err != nil || res.Code != http.StatusNotFound || p.Detail != items.ErrNotPlaced.Error() {
		t.Errorf("status = %d (body %s), want a 404 saying the item is not placed", res.Code, res.Body)
	}
}

func complete(t *testing.T, responses ...sqltest.Response) *httptest.ResponseRecorder {
	t.Helper()
	f := service(t, responses...)
	rec := httptest.NewRecorder()
	file := upload.File{ID: uploadID, Name: "report.pdf", MediaType: "application/pdf", Digest: digest(pdf), Length: int64(len(pdf))}
	if err := items.Completion(f.service, "/api/items")(rec, httptest.NewRequest(http.MethodPatch, "/api/uploads/"+uploadID, nil), file, bytes.NewReader(pdf)); err != nil {
		t.Fatal(err)
	}
	return rec
}

func TestCompletion_AnswersTheCreatedItem201AndAMatch200(t *testing.T) {
	cases := []struct {
		name      string
		responses []sqltest.Response
		status    int
	}{
		{"a created item", []sqltest.Response{none(), blob(pdf, "available"), none(), itemRow(pdf, "document", "pdf"), eventWritten()}, http.StatusCreated},
		{"the upload's own item", []sqltest.Response{itemRow(pdf, "document", "pdf")}, http.StatusCreated},
		{"another upload's item of the same content and name", []sqltest.Response{none(), blob(pdf, "available"), itemRow(pdf, "document", "pdf")}, http.StatusOK},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := complete(t, c.responses...)
			var got items.Item
			if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if res.Code != c.status || got.ID != itemID || res.Header().Get("Location") != "/api/items/"+itemID {
				t.Errorf("status = %d, item %s, Location %q, want %d with the item and its Location", res.Code, got.ID, res.Header().Get("Location"), c.status)
			}
		})
	}
}

func TestReferenceRoutes_CoveredAnswersAPageOfItems(t *testing.T) {
	h, _ := referenceRoutes(t, subtree([]driver.Value{contextID, "explicit", nil}), sqltest.WithTotal(page(itemID), 1))
	res := serve(h, http.MethodGet, "/contexts/"+contextID+"/items?size=5")
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got web.Page[items.Item]
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Items) != 1 || got.Items[0].ID != itemID || got.Total == nil || *got.Total != 1 || got.More {
		t.Errorf("page = %+v, want the one covered item", got)
	}
}

func TestReferenceRoutes_Refusals(t *testing.T) {
	path := "/contexts/" + contextID + "/items/" + itemID
	cases := []struct {
		name      string
		method    string
		path      string
		responses []sqltest.Response
		status    int
		detail    string
	}{
		{"a malformed context id", http.MethodPut, "/contexts/x/items/" + itemID, nil, http.StatusBadRequest, ""},
		{"a malformed item id", http.MethodDelete, "/contexts/" + contextID + "/items/x", nil, http.StatusBadRequest, ""},
		{"a reference read of a malformed id", http.MethodGet, "/contexts/x/items/" + itemID, nil, http.StatusBadRequest, ""},
		{"an unknown context", http.MethodPut, path, []sqltest.Response{none()}, http.StatusNotFound, items.ErrContextNotFound.Error()},
		{"an unknown item", http.MethodPut, path, []sqltest.Response{contextRow(contexts.KindExplicit), foreignKey("fk_context_item_item")}, http.StatusNotFound, items.ErrItemNotFound.Error()},
		{"a context deleted after its read", http.MethodPut, path, []sqltest.Response{contextRow(contexts.KindExplicit), foreignKey("fk_context_item_context")}, http.StatusNotFound, items.ErrContextNotFound.Error()},
		{"a query context", http.MethodPut, path, []sqltest.Response{contextRow(contexts.KindQuery)}, http.StatusConflict, items.ErrQueryContext.Error()},
		{"a withdrawing from a query context", http.MethodDelete, path, []sqltest.Response{contextRow(contexts.KindQuery)}, http.StatusConflict, items.ErrQueryContext.Error()},
		{"a withdrawing of an unknown item", http.MethodDelete, path, []sqltest.Response{contextRow(contexts.KindExplicit), affected(0), none()}, http.StatusNotFound, items.ErrItemNotFound.Error()},
		{"a covered read of a malformed id", http.MethodGet, "/contexts/x/items", nil, http.StatusBadRequest, ""},
		{"a covered read of an unknown context", http.MethodGet, "/contexts/" + contextID + "/items", []sqltest.Response{subtree()}, http.StatusNotFound, items.ErrContextNotFound.Error()},
		{"a covered read with a sort", http.MethodGet, "/contexts/" + contextID + "/items?sort=route", nil, http.StatusBadRequest, ""},
		{"a covered read with a foreign cursor", http.MethodGet, "/contexts/" + contextID + "/items?cursor=x", []sqltest.Response{subtree([]driver.Value{contextID, "explicit", nil})}, http.StatusBadRequest, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := referenceRoutes(t, c.responses...)
			res := serve(h, c.method, c.path)
			if res.Code != c.status || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Fatalf("status = %d (%s), want a %d problem", res.Code, res.Header().Get("Content-Type"), c.status)
			}
			var p web.Problem
			if err := json.Unmarshal(res.Body.Bytes(), &p); err != nil {
				t.Fatal(err)
			}
			if c.detail != "" && p.Detail != c.detail {
				t.Errorf("detail = %q, want %q", p.Detail, c.detail)
			}
		})
	}
}

func TestRoutes_DeleteAnswersNoContent(t *testing.T) {
	h, f := routes(t, affected(1), affected(1), affected(1), eventWritten())
	if res := serve(h, http.MethodDelete, "/items/"+itemID); res.Code != http.StatusNoContent || res.Body.Len() != 0 {
		t.Errorf("status = %d (body %s), want 204 with no body", res.Code, res.Body)
	}
	sameOps(t, f.rec, begin, x, x, x, x, commit)
}

func TestRoutes_DeleteRefusals(t *testing.T) {
	cases := []struct {
		name      string
		path      string
		responses []sqltest.Response
		status    int
	}{
		{"a malformed id", "/items/x", nil, http.StatusBadRequest},
		{"an unknown item", "/items/" + itemID, []sqltest.Response{affected(0), affected(0), affected(0)}, http.StatusNotFound},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h, _ := routes(t, c.responses...)
			res := serve(h, http.MethodDelete, c.path)
			if res.Code != c.status || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Errorf("status = %d (%s), want a %d problem", res.Code, res.Header().Get("Content-Type"), c.status)
			}
		})
	}
}

func TestRoutes_GetAnAnalysisAnswersItWithItsOrigin(t *testing.T) {
	h, _ := routes(t, analysisRow(answer), originRow(t))
	res := serve(h, http.MethodGet, "/items/"+itemID)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	var origin map[string]any
	if err := json.Unmarshal(got["origin"], &origin); err != nil {
		t.Fatalf("origin %s: %v", got["origin"], err)
	}
	want := map[string]any{
		"context_id": contextID, "session_id": sessionID, "turn_seq": float64(3), "model": "model-a",
		"system_prompt": "You answer from the context.", "messages": []any{"Which vendors?"},
	}
	for k, v := range want {
		if !reflect.DeepEqual(origin[k], v) {
			t.Errorf("origin[%q] = %v, want %v", k, origin[k], v)
		}
	}
	for _, k := range []string{"instruction", "schema"} {
		if _, ok := origin[k]; ok {
			t.Errorf("origin[%q] present, want a saved answer's origin without it", k)
		}
	}
	if cited, ok := origin["citations"].([]any); !ok || len(cited) != 1 {
		t.Errorf("origin citations = %v, want the one citation", origin["citations"])
	}
}

func TestRoutes_ListAnswersAnAnalysisWithoutItsOrigin(t *testing.T) {
	h, _ := routes(t, sqltest.WithTotal(analysisRow(answer), 1))
	res := serve(h, http.MethodGet, "/items?size=5")
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got struct {
		Items []map[string]json.RawMessage `json:"items"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Items) != 1 {
		t.Fatalf("items = %v, want the one analysis", got.Items)
	}
	if _, ok := got.Items[0]["origin"]; ok {
		t.Errorf("item = %v, want no origin in a paged read", got.Items[0])
	}
}

func TestRoutes_ListBySHA256AnswersThePageOfItemsOverThatContent(t *testing.T) {
	h, f := routes(t, sqltest.WithTotal(page(itemID), 1))
	res := serve(h, http.MethodGet, "/items?sha256="+digest(pdf)+"&size=1")
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got web.Page[items.Item]
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Items) != 1 || got.Items[0].ID != itemID || got.Items[0].SHA256 != digest(pdf) {
		t.Errorf("page = %+v, want the one item over the content", got)
	}
	read := f.rec.Calls()[0]
	if !strings.Contains(read.SQL, "WHERE sha256 = CAST($1 AS text)") || !slices.Contains(read.Args, any(digest(pdf))) {
		t.Errorf("read = %s %v, want the items whose sha256 is the content's", read.SQL, read.Args)
	}
}

func TestRoutes_ListBySHA256OfContentNoItemHoldsAnswersAnEmptyPage(t *testing.T) {
	h, _ := routes(t, sqltest.WithTotal(page(), 0))
	res := serve(h, http.MethodGet, "/items?sha256="+digest([]byte("no item's")))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s), want 200", res.Code, res.Body)
	}
	var got web.Page[items.Item]
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Items) != 0 || got.Total == nil || *got.Total != 0 {
		t.Errorf("page = %+v, want no items and a total of 0", got)
	}
}

func TestRoutes_ListBySHA256Refusals(t *testing.T) {
	for name, path := range map[string]string{
		"an empty sha256":        "/items?sha256=",
		"a short sha256":         "/items?sha256=abc",
		"an uppercase sha256":    "/items?sha256=" + strings.ToUpper(digest(pdf)),
		"a sha256 with a sort":   "/items?sha256=" + digest(pdf) + "&sort=name",
		"a sha256 with a filter": "/items?sha256=" + digest(pdf) + "&route[eq]=text",
	} {
		t.Run(name, func(t *testing.T) {
			h, f := routes(t)
			res := serve(h, http.MethodGet, path)
			if res.Code != http.StatusBadRequest || res.Header().Get("Content-Type") != "application/problem+json" {
				t.Fatalf("status = %d (%s), want a 400 problem", res.Code, res.Header().Get("Content-Type"))
			}
			if calls := f.rec.Calls(); len(calls) != 0 {
				t.Errorf("calls = %+v, want none", calls)
			}
		})
	}
}
