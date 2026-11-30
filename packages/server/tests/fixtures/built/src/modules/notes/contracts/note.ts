import { tags } from 'typia';

export interface CreateNoteInput{
    title: string;
    tags: string[];
}

export interface NoteSearch{
    title?: string;
    tag?: string[];
    limit?: number & tags.Type<'uint32'> & tags.Minimum<1>;
}
