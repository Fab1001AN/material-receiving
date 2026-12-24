-- Starting categories, units of measure and settings. All editable in Settings. No sample data.
insert into uoms(code,name,decimals,sort) values ('pcs','Pieces',false,1),('box','Boxes',false,2),('set','Sets',false,3),('roll','Rolls',false,4),('pack','Packs',false,5),('ft','Feet',true,6),('m','Metres',true,7),('lb','Pounds',true,8),('kg','Kilograms',true,9);
insert into categories(name,icon,sort,spec_fields) values ('Fans','fan',1,'{}'),('Motors','motor',2,'{Horsepower,Voltage}'),('Coils','coil',3,'{}'),('Miscellaneous','box',4,'{}');
insert into categories(parent_id,name,icon,sort)
select p.id, v.name, v.icon, v.sort from (values
 ('Fans','Supply Fans','fan',1),('Fans','Return Fans','fan',2),('Fans','Exhaust Fans','fan',3),('Fans','Other Fans','fan',4),
 ('Coils','DX Coil','coil-dx',1),('Coils','HW Coil','coil-hw',2),('Coils','CW Coil','coil-cw',3),('Coils','Condenser Coil','coil-cond',4),
 ('Miscellaneous','Dampers','damper',1),('Miscellaneous','VFDs','vfd',2),('Miscellaneous','Compressors','compressor',3),('Miscellaneous','Filters','filter',4),
 ('Miscellaneous','Electrical Components','electrical',5),('Miscellaneous','Mechanical Components','mechanical',6)) v(parent,name,icon,sort)
join categories p on p.name = v.parent and p.parent_id is null;
insert into settings(key,value) values
 ('company','""'),('timezone','"America/Toronto"'),('idle_minutes','10'),
 ('planning_name','"Production planning"'),('planning_url','""'),('planning_unit_url','""'),
 ('max_sheets_each','10'),('project_owner','"local"');
update categories set show_cards = true where name = 'Coils' and parent_id is null;
