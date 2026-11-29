package chat

import "github.com/JaimeStill/capstone-mikoshi/sdk/agent"

// AddTool adds t to the tools [Service.Tools] builds for every session of
// s, after the package's own.
func AddTool(s *Service, t agent.Tool) {
	s.extra = append(s.extra, t)
}
