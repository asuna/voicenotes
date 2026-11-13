# Let the model suggest session metadata, but never overrule a person

The summary call already turns a transcript into a note. It now also returns the speaker names it can support from the text and proposes the session title, and that one response is written back as session metadata: unnamed speakers get a name, and a session still titled after its uploaded file is renamed to the note's title.

Both writes are guarded by "a person has not spoken yet". A speaker whose `display_name` is set is never renamed again, and the session title is only rewritten while `title_edited_at` is null (the model's pick is still recorded in `model_suggested_title` for reference). This keeps automatic naming a convenience rather than a correctness problem: an edit is final, later regenerations cannot undo it, and no extra stage, prompt, or provider dependency is added — sessions without a configured summary provider simply keep their labels and filenames.
