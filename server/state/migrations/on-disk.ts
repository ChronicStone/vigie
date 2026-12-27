/**
 * For a table that takes the place of another: what is written in it is on the disk before the other one goes. By itself,
 * the store leaves that to the system, and a power cut in the half minute after would leave neither.
 */
export const ON_DISK = "fsync_after_insert = 1, fsync_part_directory = 1, min_rows_to_fsync_after_merge = 1";
/** Once it is in its place, it writes like the others. */
export const AS_USUAL = "fsync_after_insert, fsync_part_directory, min_rows_to_fsync_after_merge";
