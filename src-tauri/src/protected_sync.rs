use std::{fs, io, path::Path, ptr, slice};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

const FILENAME: &str = "cloud-sync.dpapi";
const SIZE_LIMIT: u64 = 128 * 1024;

fn dpapi(input: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
    if input.len() as u64 > SIZE_LIMIT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let source = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    // DPAPI allocates the output with LocalAlloc. It is owned by this call until LocalFree.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &source,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &source,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        let bytes = if output.cbData == 0 {
            Vec::new()
        } else {
            slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec()
        };
        if !encrypt && output.cbData > 0 {
            ptr::write_bytes(output.pbData, 0, output.cbData as usize);
        }
        LocalFree(output.pbData.cast());
        Ok(bytes)
    }
}

pub fn read(directory: &Path) -> io::Result<Option<String>> {
    let path = directory.join(FILENAME);
    match fs::metadata(&path) {
        Ok(metadata) if metadata.len() > SIZE_LIMIT => {
            return Err(io::ErrorKind::InvalidData.into())
        }
        Ok(_) => (),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    }
    let plain = dpapi(&fs::read(path)?, false)?;
    String::from_utf8(plain)
        .map(Some)
        .map_err(|_| io::ErrorKind::InvalidData.into())
}

pub fn write(directory: &Path, value: &str) -> io::Result<()> {
    use std::io::Write;
    let cipher = dpapi(value.as_bytes(), true)?;
    if cipher.len() as u64 > SIZE_LIMIT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(&cipher)?;
    file.as_file().sync_all()?;
    file.persist(directory.join(FILENAME))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_persists_encrypted_data_and_rejects_tampering() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path();
        assert_eq!(read(path).unwrap(), None);
        let fixture = r#"{"refreshToken":"fictional-refresh-token"}"#;
        write(path, fixture).unwrap();
        let raw = fs::read(path.join(FILENAME)).unwrap();
        assert!(!raw
            .windows(fixture.len())
            .any(|part| part == fixture.as_bytes()));
        assert_eq!(read(path).unwrap().as_deref(), Some(fixture));
        write(path, "null").unwrap();
        assert_eq!(read(path).unwrap().as_deref(), Some("null"));
        fs::write(path.join(FILENAME), b"tampered").unwrap();
        assert!(read(path).is_err());
    }
}
