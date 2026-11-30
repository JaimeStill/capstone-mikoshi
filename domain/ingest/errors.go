package ingest

import "errors"

var (
	errNotRecorded = errors.New("ingest: the content is held but its submission is not recorded")
	errFollowEnded = errors.New("ingest: the job's follow ended before the job did")
	errUnresolved  = errors.New("ingest: a batch came before its attempt's started event")
)
