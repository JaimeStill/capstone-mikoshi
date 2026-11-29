package chat_test

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/standards-lab/go-ai/protocol"

	"github.com/JaimeStill/capstone-mikoshi/domain/chat"
)

func everyItem() chat.Items {
	return chat.Items{
		protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{
			protocol.InputText{Text: "what is in the report?"},
			protocol.InputImage{ImageURL: "data:image/png;base64,AA==", Detail: protocol.ImageDetailLow},
			protocol.InputAudio{Data: []byte{1, 2, 3}, Format: protocol.AudioFormatWAV},
		}},
		protocol.Reasoning{ID: "rs_1", Status: protocol.StatusCompleted,
			Content:          []protocol.ReasoningText{{Text: "search first"}},
			Summary:          []protocol.SummaryText{{Text: "searched"}},
			EncryptedContent: "opaque"},
		protocol.FunctionCall{ID: "fc_1", Status: protocol.StatusCompleted, CallID: "call_1", Name: "search", Arguments: `{"query":"report"}`},
		protocol.FunctionCallOutput{CallID: "call_1", Output: `{"hits":[]}`},
		protocol.FunctionCallOutput{CallID: "call_2", OutputParts: []protocol.ContentPart{protocol.InputText{Text: "part"}}},
		protocol.FunctionCallOutput{CallID: "call_3"},
		protocol.Message{ID: "msg_1", Status: protocol.StatusCompleted, Role: protocol.RoleAssistant, Content: []protocol.ContentPart{
			protocol.OutputText{Text: "It holds nothing."},
			protocol.Refusal{Refusal: "no"},
		}},
	}
}

func TestItems_RoundTripsEveryItemAndPart(t *testing.T) {
	want := everyItem()
	raw, err := json.Marshal(want)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	var got chat.Items
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("Unmarshal %s: %v", raw, err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("round trip = %#v, want %#v", got, want)
	}
}

func TestItems_EncodeInOpenResponsesShape(t *testing.T) {
	raw, err := json.Marshal(chat.Items{
		protocol.Message{Role: protocol.RoleUser, Content: []protocol.ContentPart{protocol.InputText{Text: "hi"}}},
		protocol.FunctionCall{CallID: "c", Name: "list", Arguments: "{}"},
		protocol.FunctionCallOutput{CallID: "c", Output: "done"},
		protocol.FunctionCallOutput{CallID: "d"},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := `[{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]},` +
		`{"type":"function_call","call_id":"c","name":"list","arguments":"{}"},` +
		`{"type":"function_call_output","call_id":"c","output":"done"},` +
		`{"type":"function_call_output","call_id":"d","output":""}]`
	if string(raw) != want {
		t.Errorf("encoding = %s, want %s", raw, want)
	}
}

func TestItems_NilEncodesAsAnEmptyArray(t *testing.T) {
	raw, err := json.Marshal(chat.Items(nil))
	if err != nil || string(raw) != "[]" {
		t.Errorf("Marshal(nil) = %s, %v, want []", raw, err)
	}
}

func TestItems_ScanReadsTheStoredArray(t *testing.T) {
	for _, src := range []any{`[{"type":"function_call_output","call_id":"c","output":"x"}]`, []byte(`[{"type":"function_call_output","call_id":"c","output":"x"}]`)} {
		var got chat.Items
		if err := got.Scan(src); err != nil {
			t.Fatalf("Scan(%T): %v", src, err)
		}
		if want := (chat.Items{protocol.FunctionCallOutput{CallID: "c", Output: "x"}}); !reflect.DeepEqual(got, want) {
			t.Errorf("Scan(%T) = %#v, want %#v", src, got, want)
		}
	}
	var got chat.Items
	if err := got.Scan(42); err == nil {
		t.Error("Scan(int) = nil, want an error")
	}
}

func TestItems_DecodeRefusesAnUnknownType(t *testing.T) {
	cases := map[string]string{
		"item type":           `[{"type":"web_search_call"}]`,
		"content part type":   `[{"type":"message","role":"user","content":[{"type":"input_file"}]}]`,
		"reasoning part type": `[{"type":"reasoning","content":[{"type":"output_text","text":"x"}]}]`,
		"summary part type":   `[{"type":"reasoning","summary":[{"type":"reasoning_text","text":"x"}]}]`,
		"output part type":    `[{"type":"function_call_output","call_id":"c","output":[{"type":"input_file"}]}]`,
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			var got chat.Items
			if err := json.Unmarshal([]byte(raw), &got); err == nil || !strings.Contains(err.Error(), "chat: item 0") {
				t.Errorf("Unmarshal = %v, want an error naming item 0", err)
			}
		})
	}
}
