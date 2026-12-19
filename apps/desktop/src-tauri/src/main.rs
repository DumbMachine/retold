// No console window on Windows, should this ever be built there.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    retold_lib::run()
}
