//! Reads the type of Steam apps ("Game", "Application", "Tool"…) from Steam's binary `appinfo.vdf` cache.

use std::collections::{HashMap, HashSet};

const MAGIC_V27: u32 = 0x0756_4427;
const MAGIC_V28: u32 = 0x0756_4428;
const MAGIC_V29: u32 = 0x0756_4429;

/// Key names are stored inline, or as indexes in a shared string table since version 29.
enum Keys<'a> {
    Inline,
    Table(Vec<&'a [u8]>),
}

struct Reader<'a> {
    bytes: &'a [u8],
    position: usize,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, position: 0 }
    }

    fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let end = self.position.checked_add(length)?;
        let slice = self.bytes.get(self.position..end)?;
        self.position = end;
        Some(slice)
    }

    fn u8(&mut self) -> Option<u8> {
        self.take(1).map(|b| b[0])
    }

    fn u32(&mut self) -> Option<u32> {
        self.take(4)?.try_into().ok().map(u32::from_le_bytes)
    }

    fn u64(&mut self) -> Option<u64> {
        self.take(8)?.try_into().ok().map(u64::from_le_bytes)
    }

    fn c_string(&mut self) -> Option<&'a [u8]> {
        let length = self.bytes.get(self.position..)?.iter().position(|&b| b == 0)?;
        let value = self.take(length)?;
        self.take(1)?;
        Some(value)
    }

    fn key(&mut self, keys: &Keys<'a>) -> Option<&'a [u8]> {
        match keys {
            Keys::Inline => self.c_string(),
            Keys::Table(table) => table.get(self.u32()? as usize).copied(),
        }
    }
}

fn read_string_table(bytes: &[u8], offset: usize) -> Option<Vec<&[u8]>> {
    let mut reader = Reader::new(bytes.get(offset..)?);
    let count = reader.u32()?;
    let mut table = Vec::new();
    for _ in 0..count {
        table.push(reader.c_string()?);
    }
    Some(table)
}

/// Value of `appinfo/common/type` in the key-values of one app.
fn read_app_type(data: &[u8], keys: &Keys) -> Option<String> {
    let mut reader = Reader::new(data);
    let mut path: Vec<&[u8]> = Vec::new();
    loop {
        let kind = reader.u8()?;
        if kind == 8 {
            path.pop()?;
            continue;
        }
        let key = reader.key(keys)?;
        match kind {
            0 => path.push(key),
            1 => {
                let value = reader.c_string()?;
                if path.len() == 2 && path[1] == b"common" && key.eq_ignore_ascii_case(b"type") {
                    return Some(String::from_utf8_lossy(value).into_owned());
                }
            }
            2 | 3 | 4 | 6 => {
                reader.take(4)?;
            }
            7 | 10 => {
                reader.take(8)?;
            }
            _ => return None,
        }
    }
}

/// Types of the `wanted` apps. Apps that are missing or unreadable are left out of the result.
pub(crate) fn app_types(bytes: &[u8], wanted: &HashSet<u32>) -> HashMap<u32, String> {
    let mut types = HashMap::new();
    let _ = collect_app_types(bytes, wanted, &mut types);
    types
}

fn collect_app_types(bytes: &[u8], wanted: &HashSet<u32>, types: &mut HashMap<u32, String>) -> Option<()> {
    let mut reader = Reader::new(bytes);
    let magic = reader.u32()?;
    reader.u32()?;
    let keys = match magic {
        MAGIC_V27 | MAGIC_V28 => Keys::Inline,
        MAGIC_V29 => Keys::Table(read_string_table(bytes, usize::try_from(reader.u64()?).ok()?)?),
        _ => return None,
    };
    // State, update time, access token, text checksum and change number, then a binary checksum since v28
    let header_length = if magic == MAGIC_V27 { 40 } else { 60 };

    while types.len() < wanted.len() {
        let app_id = reader.u32()?;
        if app_id == 0 {
            break;
        }
        let size = reader.u32()? as usize;
        let entry = reader.take(size)?;
        if wanted.contains(&app_id) {
            if let Some(app_type) = entry.get(header_length..).and_then(|data| read_app_type(data, &keys)) {
                types.insert(app_id, app_type);
            }
        }
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY_NAMES: [&str; 5] = ["appinfo", "appid", "common", "name", "type"];

    fn push_key(out: &mut Vec<u8>, index: usize, inline: bool) {
        if inline {
            out.extend(KEY_NAMES[index].as_bytes());
            out.push(0);
        } else {
            out.extend((index as u32).to_le_bytes());
        }
    }

    fn entry(app_id: u32, name: &str, app_type: &str, inline: bool) -> Vec<u8> {
        let mut data = vec![0u8; 60];
        data.push(0);
        push_key(&mut data, 0, inline);
        data.push(2);
        push_key(&mut data, 1, inline);
        data.extend(app_id.to_le_bytes());
        data.push(0);
        push_key(&mut data, 2, inline);
        for (index, value) in [(3, name), (4, app_type)] {
            data.push(1);
            push_key(&mut data, index, inline);
            data.extend(value.as_bytes());
            data.push(0);
        }
        data.extend([8, 8, 8]);

        let mut out = app_id.to_le_bytes().to_vec();
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(data);
        out
    }

    fn appinfo(inline: bool) -> Vec<u8> {
        let mut entries = entry(2694490, "Path of Exile 2", "Game", inline);
        entries.extend(entry(431960, "Wallpaper Engine", "Application", inline));
        entries.extend(0u32.to_le_bytes());

        let mut out = (if inline { MAGIC_V28 } else { MAGIC_V29 }).to_le_bytes().to_vec();
        out.extend(1u32.to_le_bytes());
        if !inline {
            out.extend(((16 + entries.len()) as u64).to_le_bytes());
        }
        out.extend(entries);
        if !inline {
            out.extend((KEY_NAMES.len() as u32).to_le_bytes());
            for name in KEY_NAMES {
                out.extend(name.as_bytes());
                out.push(0);
            }
        }
        out
    }

    #[test]
    fn reads_types_with_inline_keys_and_with_a_string_table() {
        for inline in [true, false] {
            let types = app_types(&appinfo(inline), &HashSet::from([2694490, 431960, 42]));
            assert_eq!(types.get(&2694490).map(String::as_str), Some("Game"));
            assert_eq!(types.get(&431960).map(String::as_str), Some("Application"));
            assert!(!types.contains_key(&42));
        }
    }

    #[test]
    fn truncated_or_unknown_files_never_panic() {
        let wanted = HashSet::from([2694490, 431960]);
        for inline in [true, false] {
            let bytes = appinfo(inline);
            for length in 0..bytes.len() {
                app_types(&bytes[..length], &wanted);
            }
        }
        assert!(app_types(b"not an appinfo file", &wanted).is_empty());
    }
}
