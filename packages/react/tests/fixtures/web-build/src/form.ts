import typia from 'typia';
import type { Note } from './note';

export const validate = (input: unknown): typia.IValidation<Note> => typia.validate<Note>(input);
