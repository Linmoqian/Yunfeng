//! 被动串口采集，只解码新到字节，按序号回放有界快照。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    io::{self, Read},
    time::Instant,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    seq: u64,
    time_us: u64,
    hex: String,
    text: String,
}

pub(crate) struct Capture {
    reader: Box<dyn Read>,
    rows: VecDeque<Row>,
    seq: u64,
    pending: Vec<u8>,
    disconnected: bool,
}

impl Capture {
    pub(crate) fn new(reader: Box<dyn Read>) -> Self {
        Self {
            reader,
            rows: VecDeque::new(),
            seq: 0,
            pending: Vec::new(),
            disconnected: false,
        }
    }

    pub(crate) fn disconnected(&self) -> bool {
        self.disconnected
    }

    pub(crate) fn poll(&mut self, epoch: Instant) {
        if self.disconnected {
            return;
        }
        let mut buf = [0; 1024];
        let size = match self.reader.read(&mut buf) {
            Ok(0) => return,
            Ok(n) => n,
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::TimedOut
                        | io::ErrorKind::WouldBlock
                        | io::ErrorKind::Interrupted
                ) =>
            {
                return
            }
            Err(_) => {
                self.disconnected = true;
                return;
            }
        };
        self.seq += 1;
        let bytes = &buf[..size];
        self.pending.extend_from_slice(bytes);
        let text = decode(&mut self.pending);
        use std::fmt::Write;
        let mut hex = String::with_capacity(bytes.len() * 2);
        for b in bytes {
            let _ = write!(hex, "{b:02x}");
        }
        if self.rows.len() >= 256 {
            self.rows.pop_front();
        }
        self.rows.push_back(Row {
            seq: self.seq,
            time_us: epoch.elapsed().as_micros() as u64,
            hex,
            text,
        });
    }

    pub(crate) fn snapshot(&self, id: &str, after: u64) -> Value {
        if after > self.seq {
            return json!({"id":id,"error":"INVALID_CURSOR"});
        }
        let rows: Vec<_> = self.rows.iter().filter(|r| r.seq > after).take(4).collect();
        let gap = rows.first().map_or(0, |r| r.seq - after - 1);
        let cursor = rows.last().map_or(after, |r| r.seq);
        json!({"id":id,"result":{"rows":rows,"cursor":cursor,"gap":gap,"disconnected":self.disconnected}})
    }
}

fn decode(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    let mut rest = &pending[..];
    while !rest.is_empty() {
        match std::str::from_utf8(rest) {
            Ok(text) => {
                out.push_str(text);
                rest = &[];
            }
            Err(err) => {
                let (valid, tail) = rest.split_at(err.valid_up_to());
                out.push_str(&String::from_utf8_lossy(valid));
                rest = tail;
                let Some(len) = err.error_len() else {
                    break;
                };
                out.push('�');
                rest = &rest[len..];
            }
        }
    }
    pending.drain(..pending.len() - rest.len());
    out
}
