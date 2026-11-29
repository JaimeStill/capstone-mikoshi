package chat

import "github.com/JaimeStill/capstone-mikoshi/sdk/agent"

func AddTool(s *Service, t agent.Tool) {
	s.extra = append(s.extra, t)
}
