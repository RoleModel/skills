#!/usr/bin/env bash
set -euo pipefail
# linear-api.sh — Create, find, and update Linear issues for Sentry fixes via the Linear GraphQL API.
#
# Required env: LINEAR_API_KEY (personal API key or OAuth token)
# Required tools: curl, jq
#
# Modes:
#   create-issue   Create a Linear issue and return its branch name, identifier, and URL.
#     --team-key <KEY>        Linear team key (e.g., "ENG", "PLATFORM")
#     --title <text>          Issue title
#     --description <text>    Issue description (markdown; optional)
#     Output: {"id":"uuid","identifier":"ENG-123","branchName":"...","url":"https://linear.app/..."}
#
#   update-state   Transition an issue to a named workflow state.
#     --issue-id <UUID>       Linear issue UUID (from create-issue output)
#     --team-key <KEY>        Team key (to look up workflow states)
#     --state-name <name>     Target state name (e.g., "In Progress")
#     Output: {"success":true,"state":"In Progress"}
#
#   find-existing  Search for issues that may already track the same error.
#     --team-keys <KEYS>      Comma-separated team keys to search (e.g., "ENG,SUP")
#     --term <text>           Search term; repeat for several terms
#     --limit <n>             Results per term, 1-50 (default 10)
#     --include-closed        Also return completed, canceled, and duplicate issues (manual testing only)
#     Team keys are case-insensitive. Keeps only issues whose title or description contains the term
#     as a whole token, ignoring case ("WIDGETS-Q2" does not match "WIDGETS-Q20"; "sentry-widgets-q2" matches).
#     Output: one line per issue, most matched terms first, nothing when none match:
#       {"id":"uuid","identifier":"SUP-12","title":"...","state":"Triage","stateType":"triage","team":"SUP","url":"...","branchName":"...","terms":["..."]}
#
#   get-issue      Print one issue with its full description.
#     --issue-id <ID>         Issue UUID or identifier (e.g., "SUP-12")
#     Output: {"id":"uuid","identifier":"SUP-12","title":"...","state":"Triage","stateType":"triage","team":"SUP","url":"...","branchName":"...","description":"..."}
#
# Exit codes: 0 success, 1 API error, 2 invalid args

LINEAR_API_URL="https://api.linear.app/graphql"

for cmd in curl jq; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "$cmd is required by linear-api.sh" >&2; exit 2
  }
done

MODE=""
TEAM_KEY=""
TITLE=""
DESCRIPTION=""
ISSUE_ID=""
STATE_NAME=""
TEAM_KEYS=""
TERMS=()
LIMIT=10
INCLUDE_CLOSED=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)           MODE="$2"; shift 2 ;;
    --team-key)       TEAM_KEY="$2"; shift 2 ;;
    --title)          TITLE="$2"; shift 2 ;;
    --description)    DESCRIPTION="$2"; shift 2 ;;
    --issue-id)       ISSUE_ID="$2"; shift 2 ;;
    --state-name)     STATE_NAME="$2"; shift 2 ;;
    --team-keys)      TEAM_KEYS="$2"; shift 2 ;;
    --term)           TERMS+=("$2"); shift 2 ;;
    --limit)          LIMIT="$2"; shift 2 ;;
    --include-closed) INCLUDE_CLOSED=true; shift ;;
    *)                echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

[[ -z "$MODE" ]] && { echo "--mode required" >&2; exit 2; }
[[ -z "${LINEAR_API_KEY:-}" ]] && {
  echo "LINEAR_API_KEY environment variable required" >&2; exit 2
}

graphql() {
  local query="$1"
  local variables="${2:-{\}}"

  local response
response="$(curl -sS --fail-with-body -X POST "$LINEAR_API_URL" \
    -H "Content-Type: application/json" \
    -H "Authorization: $LINEAR_API_KEY" \
    -d "$(jq -cn --arg q "$query" --argjson v "$variables" '{query:$q,variables:$v}')")" || {
    echo "Linear API request failed (HTTP error): ${response:-<no response body>}" >&2
    exit 1
  }

  local errors
  errors="$(echo "$response" | jq -r 'if .errors then (.errors | map(.message) | join("; ")) else empty end')"
  if [[ -n "$errors" ]]; then
    echo "Linear API error: $errors" >&2
    exit 1
  fi

  echo "$response"
}

case "$MODE" in
  create-issue)
    [[ -z "$TEAM_KEY" ]] && { echo "--team-key required for create-issue" >&2; exit 2; }
    [[ -z "$TITLE" ]]    && { echo "--title required for create-issue" >&2; exit 2; }

    TEAM_RESPONSE="$(graphql '
      query($key: String!) {
        teams(filter: { key: { eq: $key } }) {
          nodes { id name key }
        }
      }
    ' "$(jq -cn --arg key "$TEAM_KEY" '{key:$key}')")"

    TEAM_ID="$(echo "$TEAM_RESPONSE" | jq -r '.data.teams.nodes[0].id // empty')"
    [[ -z "$TEAM_ID" ]] && {
      echo "no Linear team found for key: $TEAM_KEY" >&2; exit 1
    }

    CREATE_VARS="$(jq -cn \
      --arg teamId "$TEAM_ID" \
      --arg title "$TITLE" \
      --arg desc "$DESCRIPTION" \
      '{teamId:$teamId, title:$title, description:$desc}')"

    ISSUE_RESPONSE="$(graphql '
      mutation($teamId: String!, $title: String!, $description: String) {
        issueCreate(input: {
          teamId: $teamId
          title: $title
          description: $description
        }) {
          success
          issue {
            id
            identifier
            branchName
            url
          }
        }
      }
    ' "$CREATE_VARS")"

    SUCCESS="$(echo "$ISSUE_RESPONSE" | jq -r '.data.issueCreate.success')"
    if [[ "$SUCCESS" != "true" ]]; then
      echo "Linear issue creation failed" >&2
      exit 1
    fi

    echo "$ISSUE_RESPONSE" | jq -c '{
      id: .data.issueCreate.issue.id,
      identifier: .data.issueCreate.issue.identifier,
      branchName: .data.issueCreate.issue.branchName,
      url: .data.issueCreate.issue.url
    }'
    ;;
  update-state)
    [[ -z "$ISSUE_ID" ]]   && { echo "--issue-id required for update-state" >&2; exit 2; }
    [[ -z "$TEAM_KEY" ]]   && { echo "--team-key required for update-state" >&2; exit 2; }
    [[ -z "$STATE_NAME" ]] && { echo "--state-name required for update-state" >&2; exit 2; }

    TEAM_RESPONSE="$(graphql '
      query($key: String!) {
        teams(filter: { key: { eq: $key } }) {
          nodes { id }
        }
      }
    ' "$(jq -cn --arg key "$TEAM_KEY" '{key:$key}')")"

    TEAM_ID="$(echo "$TEAM_RESPONSE" | jq -r '.data.teams.nodes[0].id // empty')"
    [[ -z "$TEAM_ID" ]] && {
      echo "no Linear team found for key: $TEAM_KEY" >&2; exit 1
    }

    STATES_RESPONSE="$(graphql '
      query($teamId: ID!) {
        workflowStates(filter: { team: { id: { eq: $teamId } } }) {
          nodes { id name type }
        }
      }
    ' "$(jq -cn --arg teamId "$TEAM_ID" '{teamId:$teamId}')")"

    STATE_ID="$(echo "$STATES_RESPONSE" | jq -r \
      --arg name "$STATE_NAME" \
      '[.data.workflowStates.nodes[] | select(.name == $name) | .id] | first // empty')"
    [[ -z "$STATE_ID" ]] && {
      AVAILABLE="$(echo "$STATES_RESPONSE" | jq -r '[.data.workflowStates.nodes[].name] | join(", ")')"
      echo "no workflow state named '$STATE_NAME' for team $TEAM_KEY. Available: $AVAILABLE" >&2
      exit 1
    }

    UPDATE_RESPONSE="$(graphql '
      mutation($issueId: String!, $stateId: String) {
        issueUpdate(id: $issueId, input: { stateId: $stateId }) {
          success
          issue { state { name } }
        }
      }
    ' "$(jq -cn --arg issueId "$ISSUE_ID" --arg stateId "$STATE_ID" \
        '{issueId:$issueId, stateId:$stateId}')")"

    SUCCESS="$(echo "$UPDATE_RESPONSE" | jq -r '.data.issueUpdate.success')"
    if [[ "$SUCCESS" != "true" ]]; then
      echo "Linear issue state update failed" >&2
      exit 1
    fi

    echo "$UPDATE_RESPONSE" | jq -c '{
      success: true,
      state: .data.issueUpdate.issue.state.name
    }'
    ;;
  find-existing)
    [[ -z "$TEAM_KEYS" ]]    && { echo "--team-keys required for find-existing" >&2; exit 2; }
    [[ ${#TERMS[@]} -eq 0 ]] && { echo "at least one --term required for find-existing" >&2; exit 2; }
    [[ "$LIMIT" =~ ^[1-9][0-9]*$ ]] && (( LIMIT <= 50 )) || { echo "--limit must be an integer from 1 to 50" >&2; exit 2; }

    FILTER="$(jq -cn --arg keys "$TEAM_KEYS" --argjson closed "$INCLUDE_CLOSED" '
      {team: {key: {in: ($keys | split(",") | map(gsub("^\\s+|\\s+$"; "") | ascii_upcase) | map(select(length > 0)))}}}
      + (if $closed then {} else {state: {type: {nin: ["completed", "canceled", "duplicate"]}}} end)
    ')"

    MATCHES="[]"
    for term in "${TERMS[@]}"; do
      [[ -z "$term" ]] && { echo "--term must not be empty" >&2; exit 2; }

      SEARCH_RESPONSE="$(graphql '
        query($first: Int!, $filter: IssueFilter!) {
          issues(filter: $filter, first: $first, orderBy: updatedAt) {
            nodes {
              id
              identifier
              title
              url
              branchName
              description
              state { name type }
              team { key }
            }
          }
        }
      ' "$(jq -cn --arg term "$term" --argjson first "$(( LIMIT * 5 ))" --argjson filter "$FILTER" '{
          first: $first,
          filter: ($filter + {or: [{title: {containsIgnoreCase: $term}}, {description: {containsIgnoreCase: $term}}]})
        }')")"

      MATCHES="$(echo "$SEARCH_RESPONSE" | jq -c --arg term "$term" --argjson limit "$LIMIT" --argjson matches "$MATCHES" '
        ($term | gsub("(?<c>[.^$|?*+()\\[\\]{}\\\\/-])"; "\\\(.c)")) as $escaped
        | ("(?<![A-Za-z0-9_])" + $escaped + "(?![A-Za-z0-9_-])") as $token
        | $matches + ([.data.issues.nodes[]
          | select(((.title // "") + "\n" + (.description // "")) | test($token; "i"))][:$limit]
          | map({
            id, identifier, title,
            state: .state.name,
            stateType: .state.type,
            team: .team.key,
            url, branchName,
            term: $term
          }))
      ')"
    done

    echo "$MATCHES" | jq -c '
      reduce .[] as $m ({};
        .[$m.identifier] |= (if . then .terms += [$m.term] else ($m | del(.term)) + {terms: [$m.term]} end))
      | [.[]] | sort_by(-(.terms | length)) | .[]
    '
    ;;
  get-issue)
    [[ -z "$ISSUE_ID" ]] && { echo "--issue-id required for get-issue" >&2; exit 2; }

    ISSUE_RESPONSE="$(graphql '
      query($id: String!) {
        issue(id: $id) {
          id
          identifier
          title
          url
          branchName
          description
          state { name type }
          team { key }
        }
      }
    ' "$(jq -cn --arg id "$ISSUE_ID" '{id:$id}')")"

    [[ -z "$(echo "$ISSUE_RESPONSE" | jq -r '.data.issue.id // empty')" ]] && {
      echo "no Linear issue found: $ISSUE_ID" >&2; exit 1
    }

    echo "$ISSUE_RESPONSE" | jq -c '.data.issue | {
      id, identifier, title,
      state: .state.name,
      stateType: .state.type,
      team: .team.key,
      url, branchName, description
    }'
    ;;
  *)
    echo "unknown mode: $MODE (expected: create-issue, update-state, find-existing, get-issue)" >&2
    exit 2
    ;;
esac
