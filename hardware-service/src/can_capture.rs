//! 限制每轮读帧数，保留设备时标、主机时标及通道错误。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::can::Bus;
use serde_json::{json, Value};
use std::{collections::VecDeque, time::Instant};

pub(crate) struct Capture {
    bus: Box<dyn Bus>,
    dbc: Option<crate::dbc::Database>,
    rows: VecDeque<Value>,
    seq: u64,
    error: Option<&'static str>,
}
impl Capture {
    pub(crate) fn new(bus: Box<dyn Bus>, dbc: Option<crate::dbc::Database>) -> Self {
        Self {
            bus,
            dbc,
            rows: VecDeque::new(),
            seq: 0,
            error: None,
        }
    }
    pub(crate) fn poll(&mut self, epoch: Instant) -> bool {
        if self.error.is_some() {
            return false;
        }
        for _ in 0..64 {
            let f = match self.bus.read() {
                Ok(Some(frame)) => frame,
                Ok(None) => break,
                Err(code) => {
                    self.error = Some(code);
                    return false;
                }
            };
            if f.can_id > if f.extended { 0x1fffffff } else { 0x7ff } || f.dlc > 8 {
                self.error = Some("INVALID_CAN_FRAME");
                return false;
            }
            let len = if f.rtr { 0 } else { usize::from(f.dlc) };
            let hex: String = f.data[..len].iter().map(|b| format!("{b:02x}")).collect();
            let text = format!(
                "{} {:X} [{}] {}\n",
                if f.extended { "EXT" } else { "STD" },
                f.can_id,
                f.dlc,
                if f.rtr { "RTR" } else { &hex }
            );
            self.seq += 1;
            if self.rows.len() >= 4096 {
                self.rows.pop_front();
            }
            let mut row = json!({"seq":self.seq,"timeUs":epoch.elapsed().as_micros() as u64,"hex":hex,"text":text,
                "frame":{"canId":f.can_id,"extended":f.extended,"rtr":f.rtr,"dlc":f.dlc,"deviceUs":f.device_us}});
            if let Some(db) = &self.dbc {
                row["frame"]["dbc"] = db.decode(&f);
            }
            self.rows.push_back(row);
        }
        true
    }
    pub(crate) fn snapshot(&self, id: &str, after: u64) -> Value {
        if after > self.seq {
            return json!({"id":id,"error":"INVALID_CURSOR"});
        }
        let start = self.seq - self.rows.len() as u64;
        let gap = start.saturating_sub(after);
        let mut size = 0;
        let rows: Vec<_> = self
            .rows
            .iter()
            .skip(after.saturating_sub(start) as usize)
            .take(128)
            .take_while(|row| {
                size += row.to_string().len() + 1;
                size <= 48 * 1024
            })
            .collect();
        let cursor = after + gap + rows.len() as u64;
        json!({"id":id,"result":{"rows":rows,"cursor":cursor,"gap":gap,"error":self.error,"disconnected":self.error.is_some() && cursor==self.seq}})
    }
}
