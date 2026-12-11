package server

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// CompanionSessionPath is where the reader deletes the files of one companion
// session, when atlas.companion.delete_sessions allows it. The id is the
// session the conversation resumes, as the done step reported it.
const CompanionSessionPath = "/api/companion/session/{id}"

// Results of a session deletion, as the reader receives them.
const (
	sessionDeleted  = "deleted"
	sessionNotFound = "not-found"
	// sessionPartial: the transcript is gone but the session directory, or
	// part of it, is still there.
	sessionPartial = "partial"
	sessionRefused = "refused"
)

// sessionRunningWait is how long a deletion waits for a turn of the same
// session to end. The reader stops the turn before it asks, and the run needs
// a moment to notice; a turn still running after this is someone else's.
var sessionRunningWait = 5 * time.Second

// claudeSlugMax is the longest project directory name Claude Code writes
// as-is. A longer working directory is cut to this length and given a hash
// suffix this host does not reproduce, so it is matched by prefix and then
// proven by the transcript's own cwd.
const claudeSlugMax = 200

var claudeSlugRe = regexp.MustCompile(`[^a-zA-Z0-9]`)

// sessionTracker counts the turns running per session. A deletion holds its
// lock while it removes files, so a turn that resumes the session waits for
// the deletion instead of racing it.
type sessionTracker struct {
	mu      sync.Mutex
	running map[string]int
}

var companionSessions = &sessionTracker{running: map[string]int{}}

// begin marks a turn of session as running until the returned function runs.
func (t *sessionTracker) begin(session string) func() {
	if session == "" {
		return func() {}
	}
	t.mu.Lock()
	t.running[session]++
	t.mu.Unlock()
	var once sync.Once
	return func() {
		once.Do(func() {
			t.mu.Lock()
			if t.running[session]--; t.running[session] <= 0 {
				delete(t.running, session)
			}
			t.mu.Unlock()
		})
	}
}

// trackSessions marks session as running, and every other session id a step
// reports once, until the returned end runs.
func trackSessions(session string, emit func(CompanionStep) bool) (func(CompanionStep) bool, func()) {
	ended := []func(){companionSessions.begin(session)}
	marked := map[string]bool{session: true}
	tracked := func(step CompanionStep) bool {
		if step.Session != "" && !marked[step.Session] {
			marked[step.Session] = true
			ended = append(ended, companionSessions.begin(step.Session))
		}
		return emit(step)
	}
	return tracked, func() {
		for _, end := range ended {
			end()
		}
	}
}

// idle waits up to wait for session to have no running turn. On success it
// returns with the lock held and the caller must call the returned unlock.
func (t *sessionTracker) idle(session string, wait time.Duration) (func(), bool) {
	deadline := time.Now().Add(wait)
	for {
		t.mu.Lock()
		if t.running[session] == 0 {
			return t.mu.Unlock, true
		}
		t.mu.Unlock()
		if time.Now().After(deadline) {
			return nil, false
		}
		time.Sleep(25 * time.Millisecond)
	}
}

// claudeConfigDir is where Claude Code keeps its state: CLAUDE_CONFIG_DIR when
// set, else ~/.claude. The companion inherits this environment, so the host
// looks where the agent wrote.
func claudeConfigDir() (string, error) {
	if dir := os.Getenv("CLAUDE_CONFIG_DIR"); dir != "" {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".claude"), nil
}

// claudeProjectSlug is the directory name Claude Code gives a working
// directory under projects/: every character other than an ASCII letter or
// digit becomes '-'.
func claudeProjectSlug(dir string) string {
	return claudeSlugRe.ReplaceAllString(dir, "-")
}

// sessionDeletion is what a deletion did, or why it did not.
type sessionDeletion struct {
	Result string `json:"result"`
	// Files names what was removed, relative to the project's session
	// directory, so the answer does not spell out the host's home.
	Files  []string `json:"files,omitempty"`
	Reason string   `json:"reason,omitempty"`
	status int
	// removed are the absolute paths, for the log.
	removed []string
}

func refused(status int, reason string) sessionDeletion {
	return sessionDeletion{Result: sessionRefused, Reason: reason, status: status}
}

// deleteCompanionSession removes the transcript of one Claude Code session the
// companion ran in root, and the directory of the same id beside it, from
// Claude Code's project directory for root. Nothing outside that directory is
// touched, and a session whose transcript does not show the Atlas companion
// profile working in root is refused rather than deleted.
//
// @facet: assistance/conversations/session-file-deletion
// @facet-role: primary
func deleteCompanionSession(root, id string) sessionDeletion {
	if !sessionIDRe.MatchString(id) {
		return refused(http.StatusBadRequest, "invalid session id")
	}
	unlock, ok := companionSessions.idle(id, sessionRunningWait)
	if !ok {
		return refused(http.StatusConflict, "a turn of this session is still running")
	}
	defer unlock()

	config, err := claudeConfigDir()
	if err != nil {
		return refused(http.StatusInternalServerError, "Claude Code's configuration directory is unknown")
	}
	projects := filepath.Join(config, "projects")
	cwds := companionWorkingDirs(root)
	for _, name := range projectDirCandidates(projects, cwds) {
		result, matched := deleteFromProjectDir(filepath.Join(projects, name), id, cwds)
		if matched {
			return result
		}
	}
	return sessionDeletion{Result: sessionNotFound, status: http.StatusNotFound}
}

// companionWorkingDirs are the forms of root a transcript may record as its
// cwd: as configured, and with symbolic links resolved.
func companionWorkingDirs(root string) []string {
	dirs := []string{filepath.Clean(root)}
	if real, err := filepath.EvalSymlinks(root); err == nil && real != dirs[0] {
		dirs = append(dirs, real)
	}
	return dirs
}

// projectDirCandidates names the directories under projects that can hold
// root's sessions. Only names derived from root are returned; nothing the
// request sent takes part.
func projectDirCandidates(projects string, cwds []string) []string {
	var names []string
	var prefixes []string
	for _, cwd := range cwds {
		slug := claudeProjectSlug(cwd)
		if len(slug) <= claudeSlugMax {
			names = append(names, slug)
		} else {
			prefixes = append(prefixes, slug[:claudeSlugMax]+"-")
		}
	}
	if len(prefixes) > 0 {
		entries, _ := os.ReadDir(projects)
		for _, entry := range entries {
			for _, prefix := range prefixes {
				if strings.HasPrefix(entry.Name(), prefix) {
					names = append(names, entry.Name())
				}
			}
		}
	}
	return names
}

// deleteFromProjectDir deletes id's files in one project directory. matched
// is false when the directory holds no transcript of that id, so the next
// candidate is tried.
func deleteFromProjectDir(dir, id string, cwds []string) (sessionDeletion, bool) {
	info, err := os.Lstat(dir)
	if err != nil {
		return sessionDeletion{}, false
	}
	if !info.IsDir() {
		// A symbolic link, or anything else, standing where the project
		// directory belongs could lead anywhere.
		return refused(http.StatusForbidden, "the project session directory is not a plain directory"), true
	}
	sessions, err := os.OpenRoot(dir)
	if err != nil {
		return sessionDeletion{}, false
	}
	defer sessions.Close()

	transcript := id + ".jsonl"
	info, err = sessions.Lstat(transcript)
	if errors.Is(err, fs.ErrNotExist) {
		return sessionDeletion{}, false
	}
	if err != nil {
		return refused(http.StatusInternalServerError, "the transcript cannot be read"), true
	}
	if !info.Mode().IsRegular() {
		return refused(http.StatusForbidden, "the transcript is not a regular file"), true
	}
	sibling, err := sessions.Lstat(id)
	hasSibling := err == nil
	if hasSibling && !sibling.IsDir() {
		return refused(http.StatusForbidden, "the session directory is not a plain directory"), true
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return refused(http.StatusInternalServerError, "the session directory cannot be read"), true
	}
	file, err := sessions.Open(transcript)
	if err != nil {
		return refused(http.StatusInternalServerError, "the transcript cannot be read"), true
	}
	owned := companionTranscript(file, id, cwds)
	file.Close()
	if !owned {
		return refused(http.StatusForbidden, "not a session the Atlas companion ran in this repository"), true
	}

	result := sessionDeletion{Result: sessionDeleted, status: http.StatusOK}
	if err := sessions.Remove(transcript); err != nil {
		return refused(http.StatusInternalServerError, "the transcript could not be deleted"), true
	}
	result.Files = append(result.Files, transcript)
	result.removed = append(result.removed, filepath.Join(dir, transcript))
	if hasSibling {
		// os.Root keeps RemoveAll inside dir: a link inside the session
		// directory is removed as a link, never followed.
		if err := sessions.RemoveAll(id); err != nil {
			log.Printf("companion session %s: %s/ left in place: %v", id, filepath.Join(dir, id), err)
			result.Result = sessionPartial
			result.Reason = "the session directory could not be deleted completely"
			result.status = http.StatusInternalServerError
		} else {
			result.Files = append(result.Files, id+"/")
			result.removed = append(result.removed, filepath.Join(dir, id)+string(filepath.Separator))
		}
	}
	return result, true
}

// transcriptEntry is the part of a transcript line that proves whose session
// it is.
type transcriptEntry struct {
	Type         string `json:"type"`
	AgentSetting string `json:"agentSetting"`
	SessionID    string `json:"sessionId"`
	Cwd          string `json:"cwd"`
}

// companionTranscript reports whether a transcript belongs to session id, ran
// with the Atlas companion profile, and worked in one of cwds. Claude Code
// records the profile as an agent-setting entry and the working directory on
// every message; a transcript missing either is not the companion's.
func companionTranscript(r io.Reader, id string, cwds []string) bool {
	decoder := json.NewDecoder(r)
	var profile, place bool
	for !profile || !place {
		var entry transcriptEntry
		if err := decoder.Decode(&entry); err != nil {
			return false
		}
		if entry.SessionID != id {
			continue
		}
		if entry.Type == "agent-setting" && entry.AgentSetting == companionProfile {
			profile = true
		}
		if entry.Cwd != "" {
			if !containsString(cwds, entry.Cwd) {
				return false
			}
			place = true
		}
	}
	return true
}

func containsString(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}

// deleteSessionOf deletes a session of companion c. A companion that keeps a
// list of the sessions it started, as in a shared workspace, deletes only
// those: it would not resume any other either.
func deleteSessionOf(c *Companion, id string) sessionDeletion {
	if c.workspaceSessions != nil {
		if _, known := c.workspaceSessions.Load(id); !known {
			return refused(http.StatusForbidden, "not a session this workspace started")
		}
	}
	return deleteCompanionSession(c.Root, id)
}

// deleteCompanionSessionFiles answers CompanionSessionPath.
//
// @facet: assistance/conversations/session-file-deletion
// @facet-role: primary
func (s *Server) deleteCompanionSessionFiles(w http.ResponseWriter, r *http.Request) {
	var result sessionDeletion
	if !sameServerOrigin(r) {
		result = refused(http.StatusForbidden, "only this server's reader may delete sessions")
	} else if !s.DeleteCompanionSessions {
		result = refused(http.StatusForbidden, "atlas.companion.delete_sessions is off")
	} else {
		result = deleteSessionOf(s.companion(), r.PathValue("id"))
	}
	switch {
	case result.Result == sessionDeleted:
		log.Printf("companion session %s: deleted %s", r.PathValue("id"), strings.Join(result.removed, ", "))
	case result.Result == sessionPartial:
		log.Printf("companion session %s: deleted only %s", r.PathValue("id"), strings.Join(result.removed, ", "))
	case result.Result == sessionNotFound:
		log.Printf("companion session %s: no files to delete", r.PathValue("id"))
	default:
		log.Printf("companion session %q: refused: %s", r.PathValue("id"), result.Reason)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(result.status)
	_ = json.NewEncoder(w).Encode(result)
}
