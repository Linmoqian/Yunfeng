//! 读取经典 CAN 的非复用整数信号，未知或不可靠定义不生成数值。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::can::Frame;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub struct Database {
    messages: HashMap<u32, Message>,
    source: String,
    version: String,
    digest: String,
}
struct Message {
    length: u8,
    supported: bool,
    signals: Vec<Signal>,
}
struct Signal {
    name: String,
    unit: String,
    bits: Vec<usize>,
    signed: bool,
    factor: f64,
    offset: f64,
}

impl Signal {
    fn parse(line: &str, length: u8) -> Option<Self> {
        let (name, definition) = line.split_once(':')?;
        let name = name.trim();
        if name.is_empty()
            || name.len() > 64
            || !name.bytes().all(|c| c == b'_' || c.is_ascii_alphanumeric())
        {
            return None;
        }
        let (layout, params) = definition.split_once('(')?;
        let (bits, format) = layout.trim().split_once('@')?;
        let (start, width) = bits.split_once('|')?;
        let mut bit = start.parse::<usize>().ok()?;
        let width = width.parse::<usize>().ok()?;
        if !(1..=53).contains(&width) || !matches!(format, "0+" | "0-" | "1+" | "1-") {
            return None;
        }
        let little = format.starts_with('1');
        let mut bits = Vec::new();
        for _ in 0..width {
            if bit >= usize::from(length) * 8 {
                return None;
            }
            bits.push(bit);
            bit = if little {
                bit + 1
            } else if bit.is_multiple_of(8) {
                bit + 15
            } else {
                bit - 1
            };
        }
        if little {
            bits.reverse();
        }
        let (scale, rest) = params.split_once(')')?;
        let (factor, offset) = scale.split_once(',')?;
        let factor = factor.trim().parse::<f64>().ok()?;
        let offset = offset.trim().parse::<f64>().ok()?;
        let unit = rest.split_once('"')?.1.split_once('"')?.0;
        if !factor.is_finite() || !offset.is_finite() || unit.len() > 32 {
            return None;
        }
        Some(Self {
            name: name.into(),
            unit: unit.into(),
            bits,
            signed: format.ends_with('-'),
            factor,
            offset,
        })
    }

    fn sample(&self, frame: &Frame) -> Option<Value> {
        let mut raw = 0i64;
        for &bit in &self.bits {
            raw = raw * 2 + i64::from((frame.data[bit / 8] >> (bit % 8)) & 1);
        }
        if self.signed && raw >= (1i64 << (self.bits.len() - 1)) {
            raw -= 1i64 << self.bits.len();
        }
        let value = raw as f64 * self.factor + self.offset;
        value
            .is_finite()
            .then(|| json!({"name":self.name,"value":value,"unit":self.unit}))
    }
}

impl Database {
    /// 文件名仅作来源，不解析路径。出现歧义的标识符直接拒绝载入。
    pub fn parse(source: &str, text: &str) -> Result<Self, &'static str> {
        if source.is_empty()
            || source.len() > 96
            || source.contains(['\\', '/'])
            || text.len() > 32768
        {
            return Err("INVALID_DBC");
        }
        let mut messages = HashMap::new();
        let mut version = String::new();
        let mut current = None;
        for line in text.trim_start_matches('\u{feff}').lines().map(str::trim) {
            let mut fields = line.split_whitespace();
            match fields.next() {
                Some("VERSION") => {
                    version = line.split('"').nth(1).unwrap_or_default().to_string();
                    if version.len() > 96 {
                        return Err("INVALID_DBC");
                    }
                }
                Some("BO_") => {
                    let id = fields
                        .next()
                        .and_then(|v| v.parse::<u32>().ok())
                        .ok_or("INVALID_DBC")?;
                    let length = line
                        .split_once(':')
                        .and_then(|(_, v)| v.split_whitespace().next()?.parse::<u8>().ok())
                        .ok_or("INVALID_DBC")?;
                    if messages
                        .insert(
                            id,
                            Message {
                                length,
                                supported: length <= 8,
                                signals: vec![],
                            },
                        )
                        .is_some()
                    {
                        return Err("AMBIGUOUS_DBC");
                    }
                    current = Some(id);
                }
                Some("SG_") => {
                    let msg = current
                        .and_then(|id| messages.get_mut(&id))
                        .ok_or("INVALID_DBC")?;
                    match Signal::parse(&line[3..], msg.length) {
                        Some(signal)
                            if msg.signals.len() < 32
                                && !msg.signals.iter().any(|s| {
                                    s.name == signal.name
                                        || signal.bits.iter().any(|b| s.bits.contains(b))
                                }) =>
                        {
                            msg.signals.push(signal)
                        }
                        _ => msg.supported = false,
                    }
                }
                Some("SIG_VALTYPE_" | "SG_MUL_VAL_") => {
                    if let Some(m) = fields
                        .next()
                        .and_then(|v| v.parse().ok())
                        .and_then(|id: u32| messages.get_mut(&id))
                    {
                        m.supported = false;
                    }
                }
                _ => (),
            }
        }
        if messages.is_empty() {
            return Err("INVALID_DBC");
        }
        Ok(Self {
            source: source.into(),
            version,
            digest: format!("{:x}", Sha256::digest(text.as_bytes())),
            messages,
        })
    }

    /// 结果与原帧并存，不能解码时只返回原因与定义来源。
    pub fn decode(&self, frame: &Frame) -> Value {
        let mut row = json!({"source":self.source,"version":self.version,"digest":self.digest});
        let id = frame.can_id | if frame.extended { 1 << 31 } else { 0 };
        let reason = match self.messages.get(&id) {
            None => "UNKNOWN_FRAME",
            Some(_) if frame.rtr => "REMOTE_FRAME",
            Some(msg) if !msg.supported || msg.signals.is_empty() => "UNSUPPORTED_DEFINITION",
            Some(msg) if msg.length != frame.dlc => "LENGTH_MISMATCH",
            Some(msg) => {
                if let Some(signals) = msg
                    .signals
                    .iter()
                    .map(|s| s.sample(frame))
                    .collect::<Option<Vec<_>>>()
                {
                    row["signals"] = Value::Array(signals);
                    return row;
                }
                "INVALID_VALUE"
            }
        };
        row["reason"] = json!(reason);
        row
    }
}
