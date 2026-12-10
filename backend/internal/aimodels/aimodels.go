// Package aimodels holds the Claude and GPT models Atlas uses, as configured in
// the embedded models.yaml.
package aimodels

import (
	"bytes"
	_ "embed"
	"fmt"

	"gopkg.in/yaml.v3"
)

//go:embed models.yaml
var source []byte

// Model is one configured model.
type Model struct {
	// ID is the name passed to the agent.
	ID string `yaml:"id"`
	// Label is the name the reader shows.
	Label string `yaml:"label"`
	// Note says in a few words what the model is for.
	Note string `yaml:"note,omitempty"`
	// Role names the Atlas function a model serves.
	Role string `yaml:"role,omitempty"`
}

// Config is the content of models.yaml.
type Config struct {
	Claude []Model `yaml:"claude"`
	GPT    []Model `yaml:"gpt"`
}

// NavigationRole marks the GPT model that runs Atlas navigation turns.
const NavigationRole = "navigation"

var config = mustParse(source)

// @facet: assistance/conversations/model-selection
// @facet-role: related
// Parse reads a models configuration and checks that every model has an ID
// and a label and that exactly one GPT model has the navigation role.
func Parse(data []byte) (Config, error) {
	var c Config
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	if err := decoder.Decode(&c); err != nil {
		return Config{}, fmt.Errorf("models configuration: %w", err)
	}
	navigation := 0
	for _, m := range append(append([]Model{}, c.Claude...), c.GPT...) {
		if m.ID == "" || m.Label == "" {
			return Config{}, fmt.Errorf("models configuration: model %q needs an id and a label", m.ID)
		}
	}
	for _, m := range c.GPT {
		if m.Role == NavigationRole {
			navigation++
		}
	}
	if navigation != 1 {
		return Config{}, fmt.Errorf("models configuration: want one GPT model with role %q, found %d", NavigationRole, navigation)
	}
	return c, nil
}

func mustParse(data []byte) Config {
	c, err := Parse(data)
	if err != nil {
		panic(err)
	}
	return c
}

// Claude returns the configured Claude Code aliases in picker order.
func Claude() []Model {
	return append([]Model(nil), config.Claude...)
}

// Navigation returns the GPT model that runs Atlas navigation turns.
func Navigation() Model {
	for _, m := range config.GPT {
		if m.Role == NavigationRole {
			return m
		}
	}
	panic("models configuration has no navigation model")
}
